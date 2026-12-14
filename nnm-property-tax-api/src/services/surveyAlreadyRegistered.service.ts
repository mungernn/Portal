import { pool } from "../config/db";
import { ApiError } from "../utils/ApiError";
import { normalizeWard } from "../utils/ward";
import type { AdminTokenPayload } from "../types/admin.types";
import { event, fieldWardScope, migNo } from "./migRecord.service";

/**
 * "Already registered" (Dec 2026, migration 221). During the MIG survey (old offline records) or the survey of an
 * uploaded holding, the field staff often find the property is already a registered holding. They mark it so, with that
 * holding number (required); the Tax Daroga gives the final approval.
 *
 *   reported  -> pending (the record cannot be taken up / the survey submitted meanwhile)
 *   approved  -> the MIG record is closed ("set aside") as already registered as <holding>; a duplicate holding already
 *                made from it (MUNG-MIG- after "Add more details", or the uploaded holding) is blocked like a disputed
 *                holding (no demand notice, no payment, hidden from public search) and marked "duplicate of <holding>";
 *                its open details entry is closed. Clearing the dispute on the Disputed Holdings page undoes the block.
 *   rejected  -> nothing changes; the survey carries on.
 */

const MIG_REPORT_ROLES = ["tax_collector", "tax_surveyor", "mig_surveyor", "tax_daroga", "commissioner"];
const SURVEY_REPORT_ROLES = ["tax_surveyor", "tax_daroga", "commissioner"];
const APPROVER_ROLES = ["tax_daroga"];
const VIEW_ALL_ROLES = ["tax_daroga", "commissioner", "deputy_commissioner", "city_manager"];

export type AlreadyRegisteredSource = "mig_record" | "migrated_survey";

export interface AlreadyRegisteredReport {
  id: number;
  source: AlreadyRegisteredSource;
  migRecordId: number | null;
  surveyHoldingNo: string | null;
  ward: string | null;
  recordLabel: string;
  existingHoldingNo: string;
  remarks: string | null;
  reportedBy: string;
  reportedByRole: string;
  reportedAt: string;
  status: "pending" | "approved" | "rejected";
  decidedBy: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
  /** Side by side for the Tax Daroga. */
  surveyed: {
    owner: string | null;
    relative: string | null;
    oldHoldingNo: string | null;
    oldPid: string | null;
    address: string | null;
  } | null;
  existing: {
    owner: string | null;
    relative: string | null;
    ward: string | null;
    address: string | null;
    oldHoldingNo: string | null;
    mobile: string | null;
    builtUpSqft: number | null;
  } | null;
}

const isIn = (roles: string[], u: AdminTokenPayload) => roles.includes(u.role);

async function existingHolding(holdingNo: string, notSame: string | null) {
  const h = holdingNo.trim().toUpperCase().replace(/\s+/g, "");
  if (!h) throw ApiError.badRequest("Enter the holding number under which the property is already registered.");
  if (notSame && h === notSame.toUpperCase())
    throw ApiError.badRequest("Enter the other (already registered) holding number, not this one.");
  const { rows } = await pool.query<{ holding_no: string; duplicate_of_holding_no: string | null }>(
    `SELECT holding_no, duplicate_of_holding_no FROM properties WHERE upper(replace(holding_no, ' ', '')) = $1`,
    [h],
  );
  const p = rows[0];
  if (!p) throw ApiError.badRequest(`Holding ${holdingNo.trim()} was not found. Check the number on the demand notice / receipt.`);
  if (p.duplicate_of_holding_no)
    throw ApiError.badRequest(
      `Holding ${p.holding_no} is itself marked as a duplicate of ${p.duplicate_of_holding_no} - enter that number.`,
    );
  return p.holding_no;
}

/** Field staff: the MIG record (old offline record) is already a registered holding. */
export async function reportMigRecordAlreadyRegistered(u: AdminTokenPayload, recordId: number, holdingNo: string, remarks: string | null) {
  if (!isIn(MIG_REPORT_ROLES, u)) throw new ApiError(403, "Your login cannot report this.");
  const { rows } = await pool.query<{
    id: string;
    status: string;
    mig_number: number | null;
    ward: string | null;
    holding_no: string | null;
    owner_name: string | null;
    old_holding_no: string | null;
  }>(`SELECT id, status, mig_number, ward, holding_no, owner_name, old_holding_no FROM mig_records WHERE id = $1`, [recordId]);
  const r = rows[0];
  if (!r) throw ApiError.notFound("Record not found.");
  if (!["approved", "taken_up"].includes(r.status))
    throw ApiError.badRequest("Only a record open for survey can be marked as already registered.");
  const scope = await fieldWardScope(u);
  if (scope && !scope.includes(normalizeWard(r.ward ?? ""))) throw new ApiError(403, "This record is not in your wards.");
  const existing = await existingHolding(holdingNo, r.holding_no);
  const label = `${r.mig_number ? migNo(r.mig_number) : `Record ${r.id}`}${r.holding_no ? ` (${r.holding_no})` : ""} - ${r.owner_name ?? "?"}${r.old_holding_no ? `, old holding ${r.old_holding_no}` : ""}`;
  return insertReport(u, {
    source: "mig_record",
    migRecordId: Number(r.id),
    surveyHoldingNo: r.holding_no,
    ward: r.ward,
    label,
    existing,
    remarks,
  });
}

/** Tax Surveyor: the uploaded holding he was given to survey is already registered under another holding number. */
export async function reportSurveyAlreadyRegistered(
  u: AdminTokenPayload,
  surveyHoldingNo: string,
  holdingNo: string,
  remarks: string | null,
) {
  if (!isIn(SURVEY_REPORT_ROLES, u)) throw new ApiError(403, "Your login cannot report this.");
  const { rows } = await pool.query<{
    holding_no: string;
    status: string;
    ward: string | null;
    assigned_to_tax_surveyor_username: string | null;
    owner_name: string | null;
  }>(
    `SELECT s.holding_no, s.status, s.ward, s.assigned_to_tax_surveyor_username, p.owner_name
       FROM migrated_holding_surveys s LEFT JOIN properties p ON p.holding_no = s.holding_no WHERE s.holding_no = $1`,
    [surveyHoldingNo],
  );
  const s = rows[0];
  if (!s) throw ApiError.notFound("Survey not found.");
  if (["finalized", "already_registered"].includes(s.status)) throw ApiError.badRequest("This survey is already closed.");
  if (u.role === "tax_surveyor" && s.assigned_to_tax_surveyor_username !== u.username)
    throw new ApiError(403, "This survey is not assigned to you.");
  const existing = await existingHolding(holdingNo, s.holding_no);
  // A MIG record behind this holding is closed together with it.
  const { rows: mig } = await pool.query<{ id: string }>(
    `SELECT id FROM mig_records WHERE holding_no = $1 AND status = 'taken_up' LIMIT 1`,
    [s.holding_no],
  );
  return insertReport(u, {
    source: mig[0] ? "mig_record" : "migrated_survey",
    migRecordId: mig[0] ? Number(mig[0].id) : null,
    surveyHoldingNo: s.holding_no,
    ward: s.ward,
    label: `${s.holding_no} - ${s.owner_name ?? "?"}`,
    existing,
    remarks,
  });
}

async function insertReport(
  u: AdminTokenPayload,
  r: {
    source: AlreadyRegisteredSource;
    migRecordId: number | null;
    surveyHoldingNo: string | null;
    ward: string | null;
    label: string;
    existing: string;
    remarks: string | null;
  },
) {
  try {
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO survey_already_registered (source, mig_record_id, survey_holding_no, ward, record_label, existing_holding_no, remarks,
                                              reported_by, reported_by_username, reported_by_role)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
      [
        r.source,
        r.migRecordId,
        r.surveyHoldingNo,
        r.ward,
        r.label,
        r.existing,
        r.remarks?.trim() || null,
        u.displayName,
        u.username,
        u.role,
      ],
    );
    if (r.migRecordId) {
      await pool.query(`UPDATE mig_records SET events = events || $2::jsonb, updated_at = now() WHERE id = $1`, [
        r.migRecordId,
        event("reported as already registered", u.displayName, r.existing),
      ]);
    }
    return { id: Number(rows[0]!.id), existingHoldingNo: r.existing };
  } catch (err) {
    if ((err as { code?: string }).code === "23505")
      throw ApiError.badRequest("This has already been reported - it is with the Tax Daroga.");
    throw err;
  }
}

/** Throws while a report is waiting with the Tax Daroga (the record is not worked on meanwhile). */
export async function assertNoPendingAlreadyRegistered(k: { migRecordId?: number; holdingNo?: string }) {
  const { rows } = await pool.query<{ existing_holding_no: string }>(
    `SELECT existing_holding_no FROM survey_already_registered
      WHERE status = 'pending' AND (($1::bigint IS NOT NULL AND mig_record_id = $1) OR ($2::text IS NOT NULL AND survey_holding_no = $2)) LIMIT 1`,
    [k.migRecordId ?? null, k.holdingNo ?? null],
  );
  if (rows[0]) {
    throw ApiError.badRequest(
      `This property was reported as already registered (holding ${rows[0].existing_holding_no}) - waiting for the Tax Daroga's decision.`,
    );
  }
}

export async function listAlreadyRegistered(u: AdminTokenPayload, status: "pending" | "decided" | "all") {
  const all = isIn(VIEW_ALL_ROLES, u);
  if (!all && !isIn([...MIG_REPORT_ROLES, ...SURVEY_REPORT_ROLES], u)) throw new ApiError(403, "Not allowed.");
  const where: string[] = [];
  const params: unknown[] = [];
  if (status === "pending") where.push(`a.status = 'pending'`);
  else if (status === "decided") where.push(`a.status <> 'pending'`);
  if (!all) {
    params.push(u.username);
    where.push(`a.reported_by_username = $${params.length}`);
  }
  const { rows } = await pool.query(
    `SELECT a.*, to_char(a.reported_at AT TIME ZONE 'Asia/Kolkata', 'DD-MM-YYYY HH24:MI') AS reported_at_text,
            to_char(a.decided_at AT TIME ZONE 'Asia/Kolkata', 'DD-MM-YYYY HH24:MI') AS decided_at_text,
            m.owner_name AS m_owner, NULLIF(concat_ws(' ', m.relation, m.relative_name), '') AS m_relative, m.old_holding_no AS m_old_holding, m.old_pid AS m_old_pid,
            sp.owner_name AS s_owner, NULLIF(concat_ws(' ', sp.relation_type, sp.relation_name), '') AS s_relative, sp.old_holding_no AS s_old_holding, sp.old_pid AS s_old_pid, sp.address AS s_address,
            e.owner_name AS e_owner, NULLIF(concat_ws(' ', e.relation_type, e.relation_name), '') AS e_relative, e.ward::text AS e_ward, e.address AS e_address,
            e.old_holding_no AS e_old_holding, e.mobile_no AS e_mobile,
            (SELECT SUM(f.buildup_sqft) FROM floors f WHERE f.holding_no = e.holding_no AND COALESCE(f.closing_year, '') = '')::float AS e_sqft
       FROM survey_already_registered a
       LEFT JOIN mig_records m ON m.id = a.mig_record_id
       LEFT JOIN properties sp ON sp.holding_no = a.survey_holding_no
       LEFT JOIN properties e ON e.holding_no = a.existing_holding_no
       ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
      ORDER BY (a.status = 'pending') DESC, a.reported_at DESC LIMIT 500`,
    params,
  );
  const reports: AlreadyRegisteredReport[] = rows.map((r) => ({
    id: Number(r.id),
    source: r.source,
    migRecordId: r.mig_record_id ? Number(r.mig_record_id) : null,
    surveyHoldingNo: r.survey_holding_no,
    ward: r.ward,
    recordLabel: r.record_label,
    existingHoldingNo: r.existing_holding_no,
    remarks: r.remarks,
    reportedBy: r.reported_by,
    reportedByRole: r.reported_by_role,
    reportedAt: r.reported_at_text,
    status: r.status,
    decidedBy: r.decided_by,
    decidedAt: r.decided_at_text,
    decisionNote: r.decision_note,
    surveyed: {
      owner: r.s_owner ?? r.m_owner ?? null,
      relative: r.s_relative ?? r.m_relative ?? null,
      oldHoldingNo: r.s_old_holding ?? r.m_old_holding ?? null,
      oldPid: r.s_old_pid ?? r.m_old_pid ?? null,
      address: r.s_address ?? null,
    },
    existing:
      r.e_owner === undefined
        ? null
        : {
            owner: r.e_owner,
            relative: r.e_relative,
            ward: r.e_ward,
            address: r.e_address,
            oldHoldingNo: r.e_old_holding,
            mobile: r.e_mobile,
            builtUpSqft: r.e_sqft,
          },
  }));
  return { reports, canDecide: isIn(APPROVER_ROLES, u) };
}

export async function decideAlreadyRegistered(u: AdminTokenPayload, id: number, approve: boolean, note: string | null) {
  if (!isIn(APPROVER_ROLES, u)) throw new ApiError(403, "The Tax Daroga gives the final approval.");
  if (!approve && (!note || note.trim().length < 3)) throw ApiError.badRequest("Say why it is rejected.");
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const { rows } = await client.query<{
      id: string;
      status: string;
      source: AlreadyRegisteredSource;
      mig_record_id: string | null;
      survey_holding_no: string | null;
      existing_holding_no: string;
      reported_by: string;
    }>(`SELECT * FROM survey_already_registered WHERE id = $1 FOR UPDATE`, [id]);
    const a = rows[0];
    if (!a) throw ApiError.notFound("Report not found.");
    if (a.status !== "pending") throw ApiError.badRequest("This report has already been decided.");

    if (approve) {
      const reason = `Already registered as holding ${a.existing_holding_no} (reported by ${a.reported_by}, approved by ${u.displayName})`;
      if (a.survey_holding_no) {
        const { rows: paid } = await client.query(
          `SELECT 1 FROM transactions WHERE holding_no = $1 AND status = 'success' AND NOT cancelled LIMIT 1`,
          [a.survey_holding_no],
        );
        if (paid[0]) {
          throw ApiError.badRequest(
            `Holding ${a.survey_holding_no} already has payments recorded - those must first be moved to ${a.existing_holding_no}. Ask the Municipal Commissioner.`,
          );
        }
      }
      if (a.mig_record_id) {
        await client.query(
          `UPDATE mig_records SET status = 'set_aside', set_aside_reason = $2, existing_holding_no = $3, updated_at = now(), events = events || $4::jsonb
            WHERE id = $1 AND status IN ('approved', 'taken_up')`,
          [a.mig_record_id, reason, a.existing_holding_no, event("closed - already registered", u.displayName, a.existing_holding_no)],
        );
      }
      if (a.survey_holding_no) {
        // The duplicate holding: blocked like a disputed holding (undo from Disputed Holdings), and its open entry closed.
        await client.query(
          `UPDATE properties SET is_disputed = TRUE, dispute_remarks = $2, disputed_by = $3, disputed_by_role = $4, disputed_at = now(),
                  duplicate_of_holding_no = $5 WHERE holding_no = $1`,
          [a.survey_holding_no, `Duplicate - ${reason}`, u.displayName, u.role, a.existing_holding_no],
        );
        await client.query(
          `INSERT INTO property_dispute_log (holding_no, action, remarks, acted_by, acted_by_role) VALUES ($1, 'flagged', $2, $3, $4)`,
          [a.survey_holding_no, `Duplicate - ${reason}`, u.displayName, u.role],
        );
        await client.query(
          `UPDATE property_discrepancy_requests SET status = 'rejected', final_decided_at = now() WHERE holding_no = $1 AND status IN ('pending', 'reverted')`,
          [a.survey_holding_no],
        );
        await client.query(
          `UPDATE migrated_holding_surveys SET status = 'already_registered' WHERE holding_no = $1 AND status NOT IN ('finalized', 'already_registered')`,
          [a.survey_holding_no],
        );
      }
    } else if (a.mig_record_id) {
      await client.query(`UPDATE mig_records SET events = events || $2::jsonb, updated_at = now() WHERE id = $1`, [
        a.mig_record_id,
        event("'already registered' rejected", u.displayName, note),
      ]);
    }
    await client.query(
      `UPDATE survey_already_registered SET status = $2, decided_by = $3, decided_at = now(), decision_note = $4 WHERE id = $1`,
      [id, approve ? "approved" : "rejected", u.displayName, note?.trim() || null],
    );
    await client.query("COMMIT");
    return { status: approve ? "approved" : "rejected" };
  } catch (err) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

export async function pendingAlreadyRegisteredCount(u: AdminTokenPayload): Promise<number> {
  if (!isIn(APPROVER_ROLES, u)) return 0;
  const { rows } = await pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM survey_already_registered WHERE status = 'pending'`);
  return rows[0]?.n ?? 0;
}
