import { ApiError } from "../utils/ApiError";
import { PERIOD_TAX_RATES } from "../constants/taxRates";
import { computeStageYears, type ComputedStage } from "./computeStageYears.service";

/**
 * Pre-2011 ARV in parts of an assessment period (Dec 2026). An old holding's ARV could change within one assessment
 * period (or in several), so an entry / correction line can cover just some of the period's years, each part with its
 * own ARV. A line without years covers the whole period (as every line did before).
 */
export interface ArvRangeInput {
  period: string;
  arv: number;
  fromYear?: number | null;
  toYear?: number | null;
}
export interface ArvRange {
  period: string;
  arv: number;
  fromYear: number;
  toYear: number;
}

export const yearLabel = (y: number) => `${y}-${y + 1}`;

/** The years of the period the holding existed in. */
export function periodSpan(period: string, creationYear: number | null): { from: number; to: number } {
  const st = computeStageYears(period, 1, creationYear);
  return { from: st.startYearUsed, to: st.closingYear };
}

/** Each line with its years filled in and checked: inside the period, from <= to, and no two lines of a period overlapping. */
export function normaliseRanges(lines: ArvRangeInput[], creationYear: number | null): ArvRange[] {
  const out = lines.map((l) => {
    const span = periodSpan(l.period, creationYear);
    const fromYear = l.fromYear ?? span.from;
    const toYear = l.toYear ?? span.to;
    if (!Number.isInteger(fromYear) || !Number.isInteger(toYear) || fromYear > toYear)
      throw ApiError.badRequest(`${l.period}: the From year must not be after the To year.`);
    if (fromYear < span.from || toYear > span.to)
      throw ApiError.badRequest(`${l.period}: the years must be within ${yearLabel(span.from)} to ${yearLabel(span.to)} for this holding.`);
    const arv = Math.round(Number(l.arv) * 100) / 100;
    if (!(arv > 0)) throw ApiError.badRequest(`${l.period} (${yearLabel(fromYear)} to ${yearLabel(toYear)}): enter the ARV.`);
    return { period: l.period, arv, fromYear, toYear };
  });
  const sorted = [...out].sort((a, b) => a.period.localeCompare(b.period) || a.fromYear - b.fromYear);
  for (let i = 1; i < sorted.length; i++) {
    const a = sorted[i - 1]!;
    const b = sorted[i]!;
    if (a.period === b.period && b.fromYear <= a.toYear)
      throw ApiError.badRequest(
        `${a.period}: the parts ${yearLabel(a.fromYear)} to ${yearLabel(a.toYear)} and ${yearLabel(b.fromYear)} to ${yearLabel(b.toYear)} overlap.`,
      );
  }
  return sorted;
}

/** The tax-history row for one line: the period's rate on its ARV, for its years only. */
export function rangeStage(r: ArvRange, creationYear: number | null): ComputedStage {
  const span = periodSpan(r.period, creationYear);
  const rate = PERIOD_TAX_RATES[r.period];
  if (rate === undefined) throw ApiError.badRequest(`No known tax rate for period "${r.period}".`);
  const whole = r.fromYear === span.from && r.toYear === span.to;
  const years = r.toYear - r.fromYear + 1;
  const annual = r.arv * rate;
  return {
    periodOfAssessment: whole
      ? r.period
      : r.fromYear === r.toYear
        ? yearLabel(r.fromYear)
        : `${yearLabel(r.fromYear)} to ${yearLabel(r.toYear)}`,
    startYearUsed: r.fromYear,
    closingYear: r.toYear,
    arvInPeriod: r.arv,
    taxRateInPeriod: rate,
    annualTaxAmount: annual,
    yearsCount: years,
    totalAmount: annual * years,
  };
}
