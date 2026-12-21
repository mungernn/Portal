import { pool } from "../config/db";
import { ApiError } from "../utils/ApiError";
import { getCurrentAssessmentYearStartNum, parseYearStartOrNull } from "../utils/assessmentYear";
import { propertyRepository } from "../repositories/property.repository";
import { SURVEY_BASIS_FROM_YEAR, basisOf, stageForYear, summarizeArrears, yearTax, type PrevYearBasis } from "./arrears.service";
import { computeAutomaticStages, regenerateAutomaticTaxHistoryStages } from "./automaticTaxHistory.service";
import { listUnsettledDemandNotices, type UnsettledDemandNotice } from "./demandNotice.service";
import type { AdminTokenPayload } from "../types/admin.types";
import type { PropertyRow, TaxHistoryStageRow } from "../types/property.types";

/**
 * Previous-year figure choice (migration 224). Years before 2026-27 are charged at the holding's imported / entered
 * figure where there is one; the Tax Daroga can set a holding to the figure from its current survey instead, with a
 * reason. This shows both figures for every unpaid previous year so the choice is made knowingly.
 */

export interface BasisYear {
  year: string;
  imported: number | null;
  survey: number | null;
  /** The figure the holding is charged now. */
  used: number | null;
  /** The year's figure was fixed by an override (applies whichever basis is chosen). */
  overridden: boolean;
}

export interface BasisLogEntry {
  basis: PrevYearBasis;
  reason: string;
  setBy: string;
  setAt: string;
}

export interface PrevYearBasisView {
  holdingNo: string;
  ownerName: string;
  ward: string | null;
  taxPaidTillYear: string | null;
  basis: PrevYearBasis;
  surveyFromYear: string;
  years: BasisYear[];
  /** Previous-year arrear and penalty on each basis. */
  totals: Record<PrevYearBasis, { arrear: number; penalty: number }>;
  unsettledNotices: UnsettledDemandNotice[];
  log: BasisLogEntry[];
}

const yearLabel = (y: number) => `${y}-${String((y + 1) % 100).padStart(2, "0")}`;
const r2 = (n: number) => Math.round(n * 100) / 100;

/** The holding's stages with its survey stages worked out fresh from the current floors (in memory; nothing is written). */
function withFreshSurvey(
  holdingNo: string,
  property: PropertyRow,
  stages: TaxHistoryStageRow[],
  floors: Parameters<typeof computeAutomaticStages>[1],
): TaxHistoryStageRow[] {
  const fresh = computeAutomaticStages(property, floors).map((st, i): TaxHistoryStageRow => ({
    id: 1e12 + i,
    holding_no: holdingNo,
    period_of_assessment: st.periodOfAssessment,
    start_year_used: st.startYearUsed,
    closing_year: st.closingYear,
    arv_in_period: String(st.arvInPeriod),
    tax_rate_in_period: String(st.taxRateInPeriod),
    annual_tax_amount: String(st.annualTaxAmount),
    years_count: st.yearsCount,
    total_amount: String(st.totalAmount),
    override_reason: null,
    override_remarks: null,
    added_by: "system",
    added_date: new Date(),
    auto_generated: true,
  }));
  return [...stages.filter((s) => !s.auto_generated), ...fresh];
}

export async function getPrevYearBasis(holdingNoRaw: string): Promise<PrevYearBasisView> {
  const holdingNo = holdingNoRaw.trim().toUpperCase();
  const property = await propertyRepository.findByHoldingNo(holdingNo);
  if (!property) throw ApiError.notFound(`Holding ${holdingNo} was not found.`);
  const [stages, floors, unsettledNotices, logRows] = await Promise.all([
    propertyRepository.findTaxHistoryByHoldingNo(property.holding_no),
    propertyRepository.findFloorsByHoldingNo(property.holding_no),
    listUnsettledDemandNotices(property.holding_no),
    pool.query<{ basis: PrevYearBasis; reason: string; set_by: string; set_at: Date }>(
      "SELECT basis, reason, set_by, set_at FROM prev_year_basis_log WHERE holding_no = $1 ORDER BY set_at DESC, id DESC LIMIT 20",
      [property.holding_no],
    ),
  ]);
  const compare = withFreshSurvey(property.holding_no, property, stages, floors);
  const basis = basisOf(property);

  const created = parseYearStartOrNull(property.holding_creation_year);
  const lastYear = Math.min(getCurrentAssessmentYearStartNum() - 1, SURVEY_BASIS_FROM_YEAR - 1);
  const from = created === null ? lastYear + 1 : Math.max((parseYearStartOrNull(property.tax_paid_till_year) ?? created - 1) + 1, created);
  const years: BasisYear[] = [];
  for (let y = from; y <= lastYear; y++) {
    const imp = stageForYear(
      compare.filter((s) => !s.auto_generated && !s.override_reason),
      y,
      "imported",
    );
    const sur = stageForYear(
      compare.filter((s) => s.auto_generated),
      y,
      "survey",
    );
    const usedStage = stageForYear(stages, y, basis);
    years.push({
      year: yearLabel(y),
      imported: imp ? r2(yearTax(property, imp, y)) : null,
      survey: sur ? r2(yearTax(property, sur, y)) : null,
      used: usedStage ? r2(yearTax(property, usedStage, y)) : null,
      overridden: !!usedStage?.override_reason,
    });
  }
  const total = (b: PrevYearBasis) => {
    const s = summarizeArrears({ ...property, prev_year_basis: b }, compare);
    // Only the years before 2026-27 differ between the two; later pending years are the same on both.
    return { arrear: r2(s.totalPending), penalty: r2(s.penalty) };
  };
  return {
    holdingNo: property.holding_no,
    ownerName: property.owner_name,
    ward: property.ward,
    taxPaidTillYear: property.tax_paid_till_year,
    basis,
    surveyFromYear: yearLabel(SURVEY_BASIS_FROM_YEAR),
    years,
    totals: { imported: total("imported"), survey: total("survey") },
    unsettledNotices,
    log: logRows.rows.map((r) => ({ basis: r.basis, reason: r.reason, setBy: r.set_by, setAt: r.set_at.toISOString() })),
  };
}

/** Tax Daroga: charge this holding's previous years at the imported or the survey figure. Takes effect on the next demand notice / payment. */
export async function setPrevYearBasis(
  holdingNoRaw: string,
  basis: PrevYearBasis,
  reason: string,
  admin: AdminTokenPayload,
): Promise<PrevYearBasisView> {
  const holdingNo = holdingNoRaw.trim().toUpperCase();
  const property = await propertyRepository.findByHoldingNo(holdingNo);
  if (!property) throw ApiError.notFound(`Holding ${holdingNo} was not found.`);
  if (basisOf(property) === basis)
    throw ApiError.badRequest(`Holding ${property.holding_no} already uses the ${basis === "survey" ? "survey" : "imported"} figures.`);
  if (basis === "survey") {
    // The survey stages are written only when a holding is saved; make sure they are there and current.
    const floors = await propertyRepository.findFloorsByHoldingNo(property.holding_no);
    await regenerateAutomaticTaxHistoryStages(property.holding_no, property, floors, admin.displayName);
  }
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("UPDATE properties SET prev_year_basis = $2 WHERE holding_no = $1", [property.holding_no, basis]);
    await client.query("INSERT INTO prev_year_basis_log (holding_no, basis, reason, set_by, set_by_username) VALUES ($1, $2, $3, $4, $5)", [
      property.holding_no,
      basis,
      reason,
      admin.displayName,
      admin.username,
    ]);
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
  return getPrevYearBasis(property.holding_no);
}
