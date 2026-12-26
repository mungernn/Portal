import { pool } from "../config/db";
import { ApiError } from "../utils/ApiError";
import { parseYearStartOrNull } from "../utils/assessmentYear";
import { photoOrDocumentExt } from "../utils/uploadLimits";
import { propertyRepository } from "../repositories/property.repository";
import { propertySaveRepository } from "../repositories/propertySave.repository";
import { PERIOD_OF_ASSESSMENT_BUCKETS, PERIOD_TAX_RATES } from "../constants/taxRates";
import { normaliseRanges, periodSpan, rangeStage } from "./pre2011Ranges.service";
import { basisOf, stageForYear, yearTax } from "./arrears.service";
import type { AdminTokenPayload } from "../types/admin.types";
import type { PropertyRow, TaxHistoryStageRow } from "../types/property.types";

/**
 * Pre-2011 ARV correction (migration 226). For a holding whose pre-2011 ARV on record is wrong, the Tax Daroga enters
 * the corrected ARV for the period(s) - the tax is worked out from it (37.5% / 45% of ARV, as for the register entry) -
 * with the basis, the office order (number, date) and two proofs: the office order and a photo of the demand register.
 * The Municipal Commissioner approves or rejects. Approval adds override tax-history rows for the corrected periods
 * (they win over the figures on record; the old rows stay). Proofs and corrections are kept for ever (DB triggers).
 */

export const CORRECTION_ENTER_ROLES = ["tax_daroga"] as const;
export const CORRECTION_APPROVE_ROLES = ["commissioner"] as const;

const PRE_2011_PERIODS = Object.keys(PERIOD_OF_ASSESSMENT_BUCKETS).filter((p) => {
  const end = PERIOD_OF_ASSESSMENT_BUCKETS[p]!.end;
  return typeof end === "number" && end < 2011;
});
const r2 = (n: number) => Math.round(n * 100) / 100;

/** Consecutive years of a period charged at the same figure on record. */
export interface CorrectionSegment {
  fromYear: number;
  toYear: number;
  arv: number | null;
  annualTax: number | null;
}

export interface CorrectionPeriod {
  period: string;
  ratePercent: number;
  /** Years of the period the holding existed in. */
  startYear: number;
  closingYear: number;
  years: number;
  /** What is on record now, in parts where the ARV changed within the period (arv null = nothing on record). */
  segments: CorrectionSegment[];
  /** Kept for a whole-period view: the figure on record when it is the same for every year of the period. */
  currentArv: number | null;
  currentAnnualTax: number | null;
  /** Years of the period still unpaid (after the tax-paid-till year). */
  pendingYears: number;
  /** Each unpaid year (start year). */
  pendingYearList: number[];
}

/** The figure on record for one year: [ARV, yearly tax], nulls when nothing is on record. */
function onRecord(property: PropertyRow, stages: TaxHistoryStageRow[], y: number): [number | null, number | null] {
  const st = stageForYear(stages, y, basisOf(property));
  return st ? [r2(Number(st.arv_in_period)), r2(yearTax(property, st, y))] : [null, null];
}

/** The holding's pre-2011 periods with the ARV and tax on record now, part by part. */
function periodsFor(property: PropertyRow, stages: TaxHistoryStageRow[]): CorrectionPeriod[] {
  const creation = parseYearStartOrNull(property.holding_creation_year);
  const paidTill = parseYearStartOrNull(property.tax_paid_till_year);
  const out: CorrectionPeriod[] = [];
  for (const period of PRE_2011_PERIODS) {
    let span;
    try {
      span = periodSpan(period, creation);
    } catch {
      continue; // the holding did not exist in this period
    }
    const segments: CorrectionSegment[] = [];
    for (let y = span.from; y <= span.to; y++) {
      const [arv, tax] = onRecord(property, stages, y);
      const last = segments[segments.length - 1];
      if (last && last.arv === arv && last.annualTax === tax) last.toYear = y;
      else segments.push({ fromYear: y, toYear: y, arv, annualTax: tax });
    }
    const pendingYearList = Array.from({ length: span.to - span.from + 1 }, (_, i) => span.from + i).filter(
      (y) => paidTill === null || y > paidTill,
    );
    const uniform = segments.length === 1 ? segments[0]! : null;
    out.push({
      period,
      ratePercent: (PERIOD_TAX_RATES[period] ?? 0) * 100,
      startYear: span.from,
      closingYear: span.to,
      years: span.to - span.from + 1,
      segments,
      currentArv: uniform?.arv ?? null,
      currentAnnualTax: uniform?.annualTax ?? null,
      pendingYears: pendingYearList.length,
      pendingYearList,
    });
  }
  return out;
}

async function findHolding(holdingNo: string) {
  const property = await propertyRepository.findByHoldingNo(holdingNo.trim());
  if (!property) throw ApiError.notFound(`No holding found with number "${holdingNo}".`);
  return property;
}

const LIST_COLS = `c.id, c.holding_no, p.owner_name, normalize_ward(p.ward) AS ward, c.lines, c.basis, c.office_order_no,
  to_char(c.office_order_date, 'YYYY-MM-DD') AS office_order_date, c.status, c.entered_by_name, c.entered_at, c.decided_by_name, c.decided_at,
  c.decision_remarks,
  (SELECT json_agg(json_build_object('id', pr.id, 'kind', pr.kind, 'fileName', pr.file_name, 'mimeType', pr.mime_type, 'size', pr.file_size) ORDER BY pr.kind DESC)
     FROM pre2011_arv_correction_proofs pr WHERE pr.correction_id = c.id) AS proofs`;

/** Tax Daroga: the holding's pre-2011 periods with what is on record, and its earlier corrections. */
export async function correctionLookup(holdingNo: string) {
  const property = await findHolding(holdingNo);
  const stages = await propertyRepository.findTaxHistoryByHoldingNo(property.holding_no);
  const { rows: history } = await pool.query(
    `SELECT ${LIST_COLS} FROM pre2011_arv_corrections c JOIN properties p ON p.holding_no = c.holding_no WHERE c.holding_no = $1 ORDER BY c.entered_at DESC`,
    [property.holding_no],
  );
  return {
    holding: {
      holdingNo: property.holding_no,
      ownerName: property.owner_name,
      ward: property.ward,
      address: property.address,
      oldHoldingNo: property.old_holding_no,
      holdingCreationYear: property.holding_creation_year,
      taxPaidTillYear: property.tax_paid_till_year,
    },
    periods: periodsFor(property, stages),
    pending: history.find((h) => h.status === "pending") ?? null,
    history,
  };
}

export interface ProofInput {
  base64: string;
  mimeType: string;
  fileName: string;
}

/** Tax Daroga: the corrected ARV for one or more periods, with the basis, the office order and both proofs. */
export async function submitCorrection(
  admin: AdminTokenPayload,
  holdingNo: string,
  input: {
    lines: { period: string; newArv: number; fromYear?: number | null; toYear?: number | null }[];
    basis: string;
    officeOrderNo: string;
    officeOrderDate: string;
    officeOrder: ProofInput;
    demandRegister: ProofInput;
  },
) {
  const property = await findHolding(holdingNo);
  const stages = await propertyRepository.findTaxHistoryByHoldingNo(property.holding_no);
  const periods = periodsFor(property, stages);
  if (!input.lines.length) throw ApiError.badRequest("Enter the corrected ARV for at least one period.");
  const creation = parseYearStartOrNull(property.holding_creation_year);
  for (const l of input.lines)
    if (!periods.some((x) => x.period === l.period)) throw ApiError.badRequest(`"${l.period}" is not a pre-2011 period of this holding.`);
  // A line can cover a part of the period (the ARV changed within it); parts of a period must not overlap.
  const ranges = normaliseRanges(
    input.lines.map((l) => ({ period: l.period, arv: l.newArv, fromYear: l.fromYear, toYear: l.toYear })),
    creation,
  );
  const lines = ranges.map((r) => {
    const p = periods.find((x) => x.period === r.period)!;
    const st = rangeStage(r, creation);
    const newAnnualTax = r2(st.annualTaxAmount);
    const years = Array.from({ length: r.toYear - r.fromYear + 1 }, (_, i) => r.fromYear + i);
    const old = years.map((y) => onRecord(property, stages, y));
    const sameArv = old.every((o) => o[0] === old[0]![0]);
    const sameTax = old.every((o) => o[1] === old[0]![1]);
    if (sameArv && old[0]![0] !== null && Math.abs(old[0]![0] - r.arv) < 0.005)
      throw ApiError.badRequest(`The ARV for ${st.periodOfAssessment} is the same as on record.`);
    const pendingSet = new Set(p.pendingYearList);
    const pending = years.filter((y) => pendingSet.has(y));
    const oldTotal = old.every((o) => o[1] !== null) ? r2(old.reduce((s2, o) => s2 + (o[1] ?? 0), 0)) : null;
    return {
      period: r.period,
      fromYear: r.fromYear,
      toYear: r.toYear,
      label: st.periodOfAssessment,
      oldArv: sameArv ? old[0]![0] : null,
      oldArvVaries: !sameArv,
      oldAnnualTax: sameTax ? old[0]![1] : null,
      newArv: r.arv,
      newRatePercent: p.ratePercent,
      newAnnualTax,
      startYear: r.fromYear,
      closingYear: r.toYear,
      years: years.length,
      oldTotal,
      newTotal: r2(newAnnualTax * years.length),
      pendingYears: pending.length,
      pendingChange: r2(pending.reduce((s2, y) => s2 + newAnnualTax - (old[years.indexOf(y)]![1] ?? 0), 0)),
    };
  });
  const basis = input.basis.trim();
  if (basis.length < 10) throw ApiError.badRequest("Write the basis for this correction (at least 10 characters).");
  const orderNo = input.officeOrderNo.trim();
  if (!orderNo) throw ApiError.badRequest("Enter the office order number.");
  const today = new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.officeOrderDate) || input.officeOrderDate > today || input.officeOrderDate < "1950-01-01")
    throw ApiError.badRequest("Enter the date of the office order (not in the future).");
  const files = [
    ["office_order", "office order", input.officeOrder],
    ["demand_register", "demand register photo", input.demandRegister],
  ] as const;
  const decoded = files.map(([kind, label, f]) => {
    if (!f?.base64) throw ApiError.badRequest(`Upload the ${label} - it is required.`);
    const buffer = Buffer.from(f.base64, "base64");
    photoOrDocumentExt(f.mimeType, buffer, true);
    return { kind, buffer, mime: f.mimeType === "image/jpg" ? "image/jpeg" : f.mimeType, name: (f.fileName || `${kind}`).slice(0, 200) };
  });

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const { rows: dup } = await client.query(`SELECT 1 FROM pre2011_arv_corrections WHERE holding_no = $1 AND status = 'pending'`, [
      property.holding_no,
    ]);
    if (dup.length)
      throw ApiError.badRequest("A correction for this holding is already waiting for the Municipal Commissioner's approval.");
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO pre2011_arv_corrections (holding_no, lines, basis, office_order_no, office_order_date, entered_by_username, entered_by_name)
       VALUES ($1, $2::jsonb, $3, $4, $5, $6, $7) RETURNING id`,
      [property.holding_no, JSON.stringify(lines), basis, orderNo.slice(0, 100), input.officeOrderDate, admin.username, admin.displayName],
    );
    const id = rows[0]!.id;
    for (const d of decoded)
      await client.query(
        `INSERT INTO pre2011_arv_correction_proofs (correction_id, kind, file_name, mime_type, file_size, file_data, uploaded_by) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [id, d.kind, d.name, d.mime, d.buffer.length, d.buffer, admin.displayName],
      );
    await client.query("COMMIT");
    return { id: Number(id) };
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

export async function listCorrections(status?: "pending" | "approved" | "rejected") {
  const { rows } = await pool.query(
    `SELECT ${LIST_COLS} FROM pre2011_arv_corrections c JOIN properties p ON p.holding_no = c.holding_no
      ${status ? "WHERE c.status = $1" : ""} ORDER BY c.entered_at DESC LIMIT 500`,
    status ? [status] : [],
  );
  return rows;
}

export async function correctionPendingCount() {
  const { rows } = await pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM pre2011_arv_corrections WHERE status = 'pending'`);
  return rows[0]?.n ?? 0;
}

export async function getProof(id: number) {
  const { rows } = await pool.query<{ file_name: string; mime_type: string; file_data: Buffer }>(
    `SELECT file_name, mime_type, file_data FROM pre2011_arv_correction_proofs WHERE id = $1`,
    [id],
  );
  if (!rows[0]) throw ApiError.notFound("Proof not found.");
  return rows[0];
}

async function claim(
  client: { query: typeof pool.query },
  id: number,
  status: "approved" | "rejected",
  admin: AdminTokenPayload,
  remarks: string | null,
) {
  const { rows } = await client.query(
    `UPDATE pre2011_arv_corrections SET status = $2, decided_by_username = $3, decided_by_name = $4, decided_at = now(), decision_remarks = $5
      WHERE id = $1 AND status = 'pending' RETURNING *`,
    [id, status, admin.username, admin.displayName, remarks],
  );
  if (!rows[0]) throw ApiError.badRequest("This correction is not waiting for approval (already decided?).");
  return rows[0] as {
    holding_no: string;
    lines: { period: string; newArv: number; fromYear?: number | null; toYear?: number | null }[];
    basis: string;
    office_order_no: string;
    office_order_date: Date;
    entered_by_name: string;
  };
}

/** Municipal Commissioner: the corrected ARV takes effect - override tax-history rows for each corrected period. */
export async function approveCorrection(admin: AdminTokenPayload, id: number, remarks: string | null) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const c = await claim(client, id, "approved", admin, remarks);
    const property = await propertyRepository.findByHoldingNo(c.holding_no);
    if (!property) throw ApiError.notFound("The holding no longer exists.");
    const creation = parseYearStartOrNull(property.holding_creation_year);
    const orderDate = new Date(c.office_order_date).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" });
    const stageIds: string[] = [];
    for (const line of normaliseRanges(
      c.lines.map((l) => ({ period: l.period, arv: l.newArv, fromYear: l.fromYear, toYear: l.toYear })),
      creation,
    )) {
      const st = rangeStage(line, creation);
      const { rows: ins } = await client.query<{ id: string }>(
        `INSERT INTO tax_history_stages (holding_no, period_of_assessment, start_year_used, closing_year, arv_in_period, tax_rate_in_period,
                                         annual_tax_amount, years_count, total_amount, override_reason, override_remarks, added_by, added_date, auto_generated)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12, now(), FALSE) RETURNING id`,
        [
          c.holding_no,
          st.periodOfAssessment,
          st.startYearUsed,
          st.closingYear,
          st.arvInPeriod,
          st.taxRateInPeriod,
          st.annualTaxAmount,
          st.yearsCount,
          st.totalAmount,
          `Pre-2011 ARV correction no. ${id}`,
          `Office order ${c.office_order_no} dated ${orderDate}. ${c.basis}`.slice(0, 1000),
          `${c.entered_by_name} (ARV correction), approved by ${admin.displayName}`.slice(0, 64),
        ],
      );
      stageIds.push(ins[0]!.id);
    }
    await client.query(`UPDATE pre2011_arv_corrections SET stage_ids = $2::bigint[] WHERE id = $1`, [id, stageIds]);
    // A notice already issued carries the old figures - close it so the next payment needs a fresh notice.
    const { rowCount: closed } = await client.query(
      `UPDATE demand_notices SET superseded = TRUE WHERE holding_no = $1 AND settled = FALSE AND cancelled = FALSE AND superseded = FALSE`,
      [c.holding_no],
    );
    const version = await propertySaveRepository.nextHistoryVersion(c.holding_no, client);
    await propertySaveRepository.insertHistory(
      c.holding_no,
      version,
      "Updated",
      "Pre-2011 ARV correction",
      `Office order ${c.office_order_no} dated ${orderDate}; entered by ${c.entered_by_name}, approved by ${admin.displayName}`,
      admin.displayName,
      { pre2011ArvCorrection: c.lines, basis: c.basis, officeOrderNo: c.office_order_no, correctionId: id, approvalRemarks: remarks },
      client,
    );
    await client.query("COMMIT");
    return { approved: true, noticesClosed: closed ?? 0 };
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

export async function rejectCorrection(admin: AdminTokenPayload, id: number, reason: string) {
  const client = await pool.connect();
  try {
    await claim(client, id, "rejected", admin, reason);
    return { rejected: true };
  } finally {
    client.release();
  }
}
