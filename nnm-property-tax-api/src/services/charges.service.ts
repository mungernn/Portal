import {
  EARLY_PAYMENT_REBATE_PCT,
  LATE_FEE_MONTHLY_PCT_BEFORE_2013,
  LATE_FEE_MONTHLY_PCT_FROM_2013,
  LATE_FEE_RATE_CHANGE_DATE,
  solidWasteMonthlyRate,
} from "../constants/taxRates";
import { num } from "../utils/num";
import { parseYearStartOrNull } from "../utils/assessmentYear";
import type { PropertyRow, RebateOrLateFeeResult } from "../types/property.types";

/** When the user-charge paid-till year is unknown, the charge is treated as paid till 2025-26, i.e. it starts with 2026-27. */
const UNKNOWN_PAID_TILL_YEAR_START = 2025;

/** ANNUAL solid waste user charge for the holding's usage type (12 months - no month count is entered any more). 0 for a Bulk Waste Generator or an unknown type. */
export function annualSolidWasteCharge(property: Pick<PropertyRow, "is_bwg" | "solid_waste_charge_type">): number {
  // A holding registered as a Bulk Waste Generator handles its own waste, so no solid waste user charge applies at all.
  if (property.is_bwg) return 0;
  const monthlyRate = solidWasteMonthlyRate(property.solid_waste_charge_type);
  if (monthlyRate === undefined) return 0;
  return monthlyRate * 12;
}

/** Paying the user charge is optional only where it is above ₹1,000 a year; for smaller charges it stays compulsory. */
export const OPTIONAL_USER_CHARGE_ABOVE = 1000;
export function userChargeOptional(property: Pick<PropertyRow, "is_bwg" | "solid_waste_charge_type">): boolean {
  return annualSolidWasteCharge(property) > OPTIONAL_USER_CHARGE_ABOVE;
}

/** How many assessment years of user charge are unpaid: every year after the paid-till year (or after 2025-26 when unknown) up to the current assessment year. */
export function solidWasteYearsDue(property: Pick<PropertyRow, "assessment_year" | "solid_waste_paid_till_year">): number {
  const current = parseYearStartOrNull(property.assessment_year);
  if (current === null) return 0;
  const paidTill = parseYearStartOrNull(property.solid_waste_paid_till_year) ?? UNKNOWN_PAID_TILL_YEAR_START;
  return Math.max(0, current - paidTill);
}

/** The start year of the last assessment year whose user charge is paid (2025 when the paid-till year is unknown). */
export function solidWastePaidTillStart(property: Pick<PropertyRow, "solid_waste_paid_till_year">): number {
  return parseYearStartOrNull(property.solid_waste_paid_till_year) ?? UNKNOWN_PAID_TILL_YEAR_START;
}

/**
 * The user charge still unpaid for the years up to and including the one starting in `uptoYearStart` - what clearing
 * holding tax up to that year (part payment, old bills, old part payments) must also clear. Null when none is due.
 * Periods are labelled like the notice's user-charge period ("2024-25").
 */
export function solidWasteDueUpTo(
  property: Pick<PropertyRow, "is_bwg" | "solid_waste_charge_type" | "solid_waste_paid_till_year">,
  uptoYearStart: number,
): { years: number; fromYear: string; toYear: string; annual: number; amount: number } | null {
  const annual = annualSolidWasteCharge(property);
  const from = solidWastePaidTillStart(property) + 1;
  if (annual <= 0 || uptoYearStart < from) return null;
  const label = (y: number) => `${y}-${String((y + 1) % 100).padStart(2, "0")}`;
  const years = uptoYearStart - from + 1;
  return { years, fromYear: label(from), toYear: label(uptoYearStart), annual, amount: annual * years };
}

/** The unpaid user-charge period, for printing (e.g. 2025-26 to 2026-27), or null when nothing is due. */
export function solidWastePendingPeriod(
  property: Pick<PropertyRow, "assessment_year" | "solid_waste_paid_till_year">,
): { fromYear: string; toYear: string; years: number } | null {
  const years = solidWasteYearsDue(property);
  const current = parseYearStartOrNull(property.assessment_year);
  if (years <= 0 || current === null) return null;
  const label = (y: number) => `${y}-${String((y + 1) % 100).padStart(2, "0")}`;
  return { fromYear: label(current - years + 1), toYear: label(current), years };
}

/** The user charge payable now: the annual charge for each unpaid year. */
export function calculateSolidWasteCharge(property: PropertyRow): number {
  return annualSolidWasteCharge(property) * solidWasteYearsDue(property);
}

/**
 * Port of calculateRebateOrLateFee_() — the Apr1/Jun30/Sep30/Oct1
 * rebate-then-grace-then-late-fee schedule for one assessment year's tax,
 * evaluated as of a given date.
 *   1 Apr – 30 Jun  → early-payment rebate
 *   1 Jul – 30 Sep  → neither rebate nor fine
 *   1 Oct onward    → late fee, accrued month by month, each month priced
 *                      at whichever rate was in effect for that month
 *                      (NNM's rate changed 31 Mar 2013).
 */
export function calculateRebateOrLateFee(
  baseAmount: number,
  assessmentYearStartNum: number,
  asOfDate: Date = new Date(),
): RebateOrLateFeeResult {
  const amt = num(baseAmount);
  const dueDate = new Date(assessmentYearStartNum, 3, 1);
  const rebateEnd = new Date(assessmentYearStartNum, 5, 30);
  const graceEnd = new Date(assessmentYearStartNum, 8, 30);
  const fineStart = new Date(assessmentYearStartNum, 9, 1);

  if (asOfDate < dueDate) {
    return { rebate: 0, lateFee: 0, net: amt };
  }
  if (asOfDate <= rebateEnd) {
    const rebate = amt * EARLY_PAYMENT_REBATE_PCT;
    return { rebate, lateFee: 0, net: amt - rebate };
  }
  if (asOfDate <= graceEnd) {
    return { rebate: 0, lateFee: 0, net: amt };
  }

  let lateFee = 0;
  let cursor = new Date(fineStart.getFullYear(), fineStart.getMonth(), 1);
  const lastMonth = new Date(asOfDate.getFullYear(), asOfDate.getMonth(), 1);
  while (cursor <= lastMonth) {
    const rate = cursor <= LATE_FEE_RATE_CHANGE_DATE ? LATE_FEE_MONTHLY_PCT_BEFORE_2013 : LATE_FEE_MONTHLY_PCT_FROM_2013;
    lateFee += amt * rate;
    cursor = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1);
  }
  return { rebate: 0, lateFee, net: amt + lateFee };
}
/**
 * After a demand notice is paid: where "user charge paid till" moves to and the user charge collected, or null.
 * A full notice collects every unpaid year up to the current one; a part-payment notice the years it clears (it
 * prints them as its user-charge period). Nothing moves when the owner left the user charge out of the notice.
 */
export function solidWasteSettledByNotice(
  property: PropertyRow,
  notice: { part_payment?: boolean | null; paid_through_year?: string | null; snapshot?: unknown },
): { newPaidTill: string; amount: number } | null {
  const totals = (notice.snapshot as { totals?: { solidWasteNotIncluded?: unknown; solidWaste?: { years?: number; annual?: string } } } | null)?.totals;
  if (totals?.solidWasteNotIncluded) return null;
  if (notice.part_payment && notice.paid_through_year) {
    const through = parseYearStartOrNull(notice.paid_through_year);
    if (through === null || !totals?.solidWaste) return null; // an older part notice that did not collect it
    const due = solidWasteDueUpTo(property, through);
    if (!due) return null; // already moved since the notice was printed
    return { newPaidTill: `${through}-${through + 1}`, amount: Math.min(due.amount, num(totals.solidWaste.annual) * (totals.solidWaste.years ?? 0)) };
  }
  if (solidWasteYearsDue(property) > 0 && annualSolidWasteCharge(property) > 0 && property.assessment_year)
    return { newPaidTill: property.assessment_year, amount: calculateSolidWasteCharge(property) };
  return null;
}
