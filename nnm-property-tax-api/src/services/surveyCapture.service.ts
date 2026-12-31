/**
 * Survey capture by the surveyor, entry by the counter operator (migration 234).
 *
 * A Tax Surveyor (Property Survey Worklist holdings and old MIG holdings of his wards) or a MIG Surveyor (old MIG
 * holdings of his wards) who has surveyed a holding may record just its GPS location and a photo and forward it to the
 * counter operator, instead of entering every detail himself (he still can, through the full form). The operator enters
 * the full details as for any holding, with the PDF of the survey form the surveyor filled in; the entry
 * (property_discrepancy_requests, purpose 'operator_survey') goes Tax Daroga -> City Manager -> DMC.
 */
import fs from "node:fs";
import path from "node:path";
import { pool } from "../config/db";
import { env } from "../config/env";
import { ApiError } from "../utils/ApiError";
import { normalizeWard } from "../utils/ward";
import { photoOrDocumentExt } from "../utils/uploadLimits";
import { MIGRATED_HOLDING_NO_PREFIX } from "../constants/taxRates";
import { fieldWardScope, takeUp } from "./migRecord.service";
import {
  markWorklistSurveyed,
  reportPropertyDiscrepancy,
  resubmitDiscrepancyAfterRevert,
  type DiscrepancyPhotoInputs,
} from "./propertyDiscrepancy.service";
import type { AdminTokenPayload } from "../types/admin.types";
import type { PropertySaveInput } from "../types/propertySave.types";

const SURVEYORS = ["tax_surveyor", "mig_surveyor"];
const inMunger = (lat: number, lng: number) => lat > 24 && lat < 27 && lng > 85 && lng < 88;

async function writeFile(dir: string, holdingNo: string, kind: string, base64: string, mime: string, pdf: boolean): Promise<string> {
  const buffer = Buffer.from(base64, "base64");
  if (!buffer.length) throw ApiError.badRequest("The file is empty.");
  const ext = photoOrDocumentExt(mime, buffer, pdf);
  if (ext !== "pdf") {
    const jpeg = buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
    const png = buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    if (!jpeg && !png) throw ApiError.badRequest("That file is not a photo - take it again.");
  }
  if (pdf && ext !== "pdf") throw ApiError.badRequest("Upload the filled survey form as a PDF.");
  const relativePath = path.join(dir, `${holdingNo.replace(/[^A-Za-z0-9-]/g, "_")}-${kind}-${Date.now()}.${ext}`);
  const fullPath = path.join(env.PHOTO_UPLOAD_DIR, relativePath);
  await fs.promises.mkdir(path.dirname(fullPath), { recursive: true });
  await fs.promises.writeFile(fullPath, buffer);
  return relativePath;
}

// ---------------------------------------------------------------- surveyor

export interface CaptureInput {
  holdingNo?: string | null;
  migRecordId?: number | null;
  gpsLat: number;
  gpsLng: number;
  gpsAccuracy?: number | null;
  photoBase64Data: string;
  photoMimeType: string;
  remarks?: string | null;
}

/** Surveyor: the GPS location and photo of a surveyed holding, forwarded to the counter operator for entry. */
export async function createCapture(admin: AdminTokenPayload, input: CaptureInput) {
  if (!SURVEYORS.includes(admin.role)) throw new ApiError(403, "Only a Tax Surveyor or MIG Surveyor forwards a survey to the operator.");
  if (!inMunger(input.gpsLat, input.gpsLng))
    throw ApiError.badRequest("The GPS location is not in Munger - capture it again at the holding.");
  // An old MIG record not yet taken up becomes its MUNG-MIG- holding first (as "Add more details" does).
  let holdingNo = input.holdingNo?.trim().toUpperCase() ?? "";
  if (input.migRecordId) holdingNo = (await takeUp(admin, input.migRecordId)).holdingNo;
  if (!holdingNo) throw ApiError.badRequest("Choose the holding.");
  const { rows } = await pool.query<{ ward: string | null; survey_status: string | null; surveyor: string | null }>(
    `SELECT normalize_ward(p.ward) AS ward, p.survey_status, (SELECT ws.username FROM ward_surveyor(p.ward) ws) AS surveyor
       FROM properties p WHERE p.holding_no = $1`,
    [holdingNo],
  );
  const h = rows[0];
  if (!h) throw ApiError.notFound("Holding not found.");
  const mig = holdingNo.startsWith(MIGRATED_HOLDING_NO_PREFIX);
  if (mig) {
    const scope = await fieldWardScope(admin);
    if (scope && !scope.includes(normalizeWard(h.ward ?? ""))) throw new ApiError(403, "This holding is not in your wards.");
  } else {
    if (admin.role !== "tax_surveyor") throw new ApiError(403, "Worklist holdings are surveyed by the ward's Tax Surveyor.");
    if (!h.survey_status) throw ApiError.badRequest("This holding is not on the Property Survey Worklist.");
    if (h.surveyor && h.surveyor !== admin.username) throw new ApiError(403, "This holding's ward is assigned to another Tax Surveyor.");
  }
  const { rows: busy } = await pool.query<{ status: string; reported_by_display_name: string }>(
    `SELECT status, reported_by_display_name FROM property_discrepancy_requests WHERE holding_no = $1 AND status IN ('pending', 'reverted') LIMIT 1`,
    [holdingNo],
  );
  if (busy[0])
    throw ApiError.badRequest(
      busy[0].status === "pending"
        ? "This holding's details are already entered and under approval."
        : `${busy[0].reported_by_display_name}'s entry for this holding was sent back for correction - it is being redone.`,
    );
  const photoPath = await writeFile("survey-captures", holdingNo, "photo", input.photoBase64Data, input.photoMimeType, false);
  try {
    const { rows: ins } = await pool.query<{ id: string }>(
      `INSERT INTO survey_captures (holding_no, kind, gps_lat, gps_lng, gps_accuracy_m, photo_path, remarks, captured_by_username, captured_by_name, captured_by_role)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
      [
        holdingNo,
        mig ? "mig" : "worklist",
        input.gpsLat,
        input.gpsLng,
        input.gpsAccuracy ?? null,
        photoPath,
        input.remarks?.trim() || null,
        admin.username,
        admin.displayName,
        admin.role,
      ],
    );
    if (!mig) await markWorklistSurveyed(holdingNo, admin);
    return { id: Number(ins[0]!.id), holdingNo };
  } catch (e) {
    await fs.promises.unlink(path.join(env.PHOTO_UPLOAD_DIR, photoPath)).catch(() => undefined);
    if (e instanceof Error && e.message.includes("uq_survey_capture_open"))
      throw ApiError.badRequest("This holding's GPS and photo are already with the operator.");
    throw e;
  }
}

/**
 * The surveyor's red buttons: worklist holdings still to survey, and old MIG holdings of his wards still to survey -
 * old records not yet taken up, and those taken up whose details are not entered, not under approval and not already
 * forwarded to the operator.
 */
export async function surveyorPendingCounts(admin: AdminTokenPayload) {
  if (!SURVEYORS.includes(admin.role)) throw new ApiError(403, "Not a surveyor.");
  const scope = (await fieldWardScope(admin)) ?? [];
  const { rows } = await pool.query<{ mig: number }>(
    `SELECT count(*)::int AS mig FROM mig_records r
      WHERE normalize_ward(r.ward) = ANY($1::text[])
        AND (r.status = 'approved'
             OR (r.status = 'taken_up' AND r.holding_no LIKE 'MUNG-MIG-%'
                 AND NOT EXISTS (SELECT 1 FROM property_discrepancy_requests d WHERE d.holding_no = r.holding_no AND d.status IN ('pending', 'approved', 'reverted'))
                 AND NOT EXISTS (SELECT 1 FROM survey_captures c WHERE c.holding_no = r.holding_no AND c.status = 'with_operator')))`,
    [scope],
  );
  return { oldMigToSurvey: rows[0]?.mig ?? 0 };
}

// ---------------------------------------------------------------- counter operator

export type OperatorTab = "to_enter" | "sent_back" | "entered";

const LIST = `
  SELECT c.id::int, c.holding_no, c.kind, c.gps_lat, c.gps_lng, c.gps_accuracy_m, c.remarks, c.captured_by_name, c.captured_by_role,
         c.captured_at, c.status, c.request_id::int, c.entered_by_name, c.entered_at,
         p.owner_name, normalize_ward(p.ward) AS ward, p.address, p.old_holding_no,
         d.status AS request_status, d.current_stage, d.revert_comment, d.reverted_by
    FROM survey_captures c
    JOIN properties p ON p.holding_no = c.holding_no
    LEFT JOIN property_discrepancy_requests d ON d.id = c.request_id`;
const TAB_WHERE: Record<OperatorTab, string> = {
  to_enter: `c.status = 'with_operator'`,
  sent_back: `c.status = 'entered' AND d.status = 'reverted'`,
  entered: `c.status = 'entered' AND d.status <> 'reverted'`,
};

export async function listForOperator(tab: OperatorTab) {
  const { rows } = await pool.query(
    `${LIST} WHERE ${TAB_WHERE[tab]} ORDER BY ${tab === "entered" ? "c.entered_at DESC" : "c.captured_at"} LIMIT ${tab === "entered" ? 300 : 2000}`,
  );
  return rows;
}

export async function operatorCounts() {
  const { rows } = await pool.query<{ to_enter: number; sent_back: number }>(
    `SELECT count(*) FILTER (WHERE c.status = 'with_operator')::int AS to_enter,
            count(*) FILTER (WHERE c.status = 'entered' AND d.status = 'reverted')::int AS sent_back
       FROM survey_captures c LEFT JOIN property_discrepancy_requests d ON d.id = c.request_id`,
  );
  return { toEnter: rows[0]?.to_enter ?? 0, sentBack: rows[0]?.sent_back ?? 0 };
}

export async function getCapture(id: number) {
  const { rows } = await pool.query(`${LIST} WHERE c.id = $1`, [id]);
  if (!rows[0]) throw ApiError.notFound("Survey not found.");
  const { rows: req } = rows[0].request_id
    ? await pool.query(`SELECT proposed_data, discrepancy_notes FROM property_discrepancy_requests WHERE id = $1`, [rows[0].request_id])
    : { rows: [] };
  return { ...rows[0], proposed_data: req[0]?.proposed_data ?? null, discrepancy_notes: req[0]?.discrepancy_notes ?? null };
}

export async function capturePhotoFile(id: number): Promise<string> {
  const { rows } = await pool.query<{ photo_path: string }>(`SELECT photo_path FROM survey_captures WHERE id = $1`, [id]);
  if (!rows[0]) throw ApiError.notFound("Photo not found.");
  const base = path.resolve(env.PHOTO_UPLOAD_DIR);
  const full = path.resolve(base, rows[0].photo_path);
  if (!full.startsWith(base + path.sep) || !fs.existsSync(full)) throw ApiError.notFound("Photo file not found.");
  return full;
}

type Operator = { username: string; displayName: string };
const operatorActor = (o: Operator) =>
  ({ username: o.username, displayName: o.displayName, role: "operator" }) as unknown as AdminTokenPayload;
const noPhotos = (lat: number, lng: number): DiscrepancyPhotoInputs => ({
  gpsLat: lat,
  gpsLng: lng,
  photoBase64Data: undefined,
  photoMimeType: undefined,
  previousReceiptPhotoBase64Data: undefined,
  previousReceiptPhotoMimeType: undefined,
  aadhaarPhotoBase64Data: undefined,
  aadhaarPhotoMimeType: undefined,
});

/** Counter operator: the full details of a forwarded survey, with the surveyor's filled form (PDF) - to the Tax Daroga. */
export async function operatorEnter(
  op: Operator,
  id: number,
  notes: string,
  proposedData: PropertySaveInput,
  pdf: { base64: string; mime: string },
) {
  if (notes.trim().length < 3) throw ApiError.badRequest("Write a line about the survey (remarks).");
  const { rows } = await pool.query<{
    holding_no: string;
    status: string;
    gps_lat: number;
    gps_lng: number;
    photo_path: string;
    captured_by_name: string;
  }>(`SELECT holding_no, status, gps_lat, gps_lng, photo_path, captured_by_name FROM survey_captures WHERE id = $1`, [id]);
  const c = rows[0];
  if (!c) throw ApiError.notFound("Survey not found.");
  if (c.status !== "with_operator") throw ApiError.badRequest("This survey has already been entered.");
  const formPath = await writeFile("survey-forms", c.holding_no, "form", pdf.base64, pdf.mime, true);
  try {
    const request = await reportPropertyDiscrepancy(
      c.holding_no,
      operatorActor(op),
      `${notes.trim()} [Surveyed by ${c.captured_by_name}; entered by the counter operator ${op.displayName} from the survey form.]`,
      proposedData,
      noPhotos(c.gps_lat, c.gps_lng),
      "operator_survey",
      { photoPath: c.photo_path, surveyFormPath: formPath, submittedStage: "operator" },
    );
    const { rowCount } = await pool.query(
      `UPDATE survey_captures SET status = 'entered', request_id = $2, entered_by_username = $3, entered_by_name = $4, entered_at = now()
        WHERE id = $1 AND status = 'with_operator'`,
      [id, request.id, op.username, op.displayName],
    );
    if (!rowCount) throw ApiError.badRequest("This survey was entered by someone else meanwhile.");
    return { requestId: request.id, holdingNo: c.holding_no };
  } catch (e) {
    await fs.promises.unlink(path.join(env.PHOTO_UPLOAD_DIR, formPath)).catch(() => undefined);
    throw e;
  }
}

/** Counter operator: correct and resend an entry the Tax Daroga / City Manager / DMC sent back (a new PDF optional). */
export async function operatorResubmit(
  op: Operator,
  id: number,
  notes: string,
  proposedData: PropertySaveInput,
  pdf: { base64: string; mime: string } | null,
) {
  const { rows } = await pool.query<{ holding_no: string; request_id: string | null; gps_lat: number; gps_lng: number }>(
    `SELECT holding_no, request_id, gps_lat, gps_lng FROM survey_captures WHERE id = $1 AND status = 'entered'`,
    [id],
  );
  const c = rows[0];
  if (!c?.request_id) throw ApiError.notFound("Survey not found.");
  const formPath = pdf ? await writeFile("survey-forms", c.holding_no, "form", pdf.base64, pdf.mime, true) : null;
  try {
    const r = await resubmitDiscrepancyAfterRevert(
      Number(c.request_id),
      operatorActor(op),
      notes,
      proposedData,
      noPhotos(c.gps_lat, c.gps_lng),
    );
    if (formPath)
      await pool.query(`UPDATE property_discrepancy_requests SET survey_form_path = $2 WHERE id = $1`, [c.request_id, formPath]);
    return { requestId: r.id };
  } catch (e) {
    if (formPath) await fs.promises.unlink(path.join(env.PHOTO_UPLOAD_DIR, formPath)).catch(() => undefined);
    throw e;
  }
}
