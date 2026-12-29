/**
 * Annual tax now vs the old system's data (the imported data dump).
 *
 * The old system's figures survive in the holdings' imported tax history periods (tax_history_stages rows that are not
 * system-generated - the same "imported / entered figure" the previous-year basis uses). For each holding, the period
 * covering the latest year up to last assessment year gives the old annual tax and ARV; it is compared with the
 * holding's annual tax now (current surveyed floors, current rates and factors). Holdings without such a period cannot
 * be compared and are counted separately.
 */
import { pool } from "../config/db";
import { normalizeWard } from "../utils/ward";
import { getCurrentAssessmentYearStartNum } from "../utils/assessmentYear";

export interface TaxChangeRow {
  holding_no: string;
  old_holding_no: string | null;
  owner_name: string;
  ward: string | null;
  usage_types: string | null;
  exempt: boolean;
  old_period: string | null;
  old_arv: number | null;
  old_tax: number | null;
  new_arv: number;
  new_tax: number;
  change: number | null;
  direction: "increased" | "reduced" | "unchanged" | "no_old_figure";
}

interface Bucket {
  holdings: number;
  oldTax: number;
  newTax: number;
  change: number;
}
const bucket = (): Bucket => ({ holdings: 0, oldTax: 0, newTax: 0, change: 0 });
const r2 = (n: number) => Math.round(n * 100) / 100;

export async function taxChangeRows(wardIn?: string): Promise<{ rows: TaxChangeRow[]; lastYear: string }> {
  const lastStart = getCurrentAssessmentYearStartNum() - 1;
  const ward = wardIn?.trim() ? normalizeWard(wardIn) : null;
  const { rows } = await pool.query<TaxChangeRow & { old_arv: string | null; old_tax: string | null; new_arv: string; new_tax: string }>(
    `WITH old AS (
       SELECT DISTINCT ON (holding_no) holding_no, period_of_assessment, arv_in_period, annual_tax_amount
         FROM tax_history_stages
        WHERE NOT auto_generated AND start_year_used <= $1
        ORDER BY holding_no, start_year_used DESC, id DESC
     )
     SELECT p.holding_no, p.old_holding_no, p.owner_name, p.ward, coalesce(p.is_tax_exempt, false) AS exempt,
            (SELECT string_agg(DISTINCT f.usage_type, '; ') FROM floors f WHERE f.holding_no = p.holding_no AND f.closing_year IS NULL) AS usage_types,
            o.period_of_assessment AS old_period, o.arv_in_period AS old_arv, o.annual_tax_amount AS old_tax,
            coalesce(p.arv, 0) + coalesce(p.vacant_arv, 0) AS new_arv, coalesce(p.tax_payable, 0) AS new_tax
       FROM properties p LEFT JOIN old o ON o.holding_no = p.holding_no
      WHERE p.duplicate_of_holding_no IS NULL AND ($2::text IS NULL OR p.ward = $2)
      ORDER BY p.ward, p.holding_no`,
    [lastStart, ward],
  );
  return {
    lastYear: `${lastStart}-${String(lastStart + 1).slice(-2)}`,
    rows: rows.map((r) => {
      const oldTax = r.old_tax === null ? null : Number(r.old_tax);
      const newTax = Number(r.new_tax);
      const change = oldTax === null ? null : r2(newTax - oldTax);
      return {
        ...r,
        old_arv: r.old_arv === null ? null : Number(r.old_arv),
        old_tax: oldTax,
        new_arv: Number(r.new_arv),
        new_tax: newTax,
        change,
        // Differences under one rupee are rounding, not a change.
        direction: change === null ? "no_old_figure" : change >= 1 ? "increased" : change <= -1 ? "reduced" : "unchanged",
      };
    }),
  };
}

export async function taxChangeSummary(wardIn?: string) {
  const { rows, lastYear } = await taxChangeRows(wardIn);
  const total = { increased: bucket(), reduced: bucket(), unchanged: bucket(), no_old_figure: bucket() };
  const wards = new Map<string, typeof total>();
  for (const r of rows) {
    const w = r.ward ?? "-";
    if (!wards.has(w)) wards.set(w, { increased: bucket(), reduced: bucket(), unchanged: bucket(), no_old_figure: bucket() });
    for (const t of [total, wards.get(w)!]) {
      const b = t[r.direction];
      b.holdings += 1;
      b.oldTax += r.old_tax ?? 0;
      b.newTax += r.new_tax;
      b.change += r.change ?? 0;
    }
  }
  const rb = (b: Bucket): Bucket => ({ holdings: b.holdings, oldTax: r2(b.oldTax), newTax: r2(b.newTax), change: r2(b.change) });
  const round = (t: typeof total): Record<TaxChangeRow["direction"], Bucket> => ({
    increased: rb(t.increased),
    reduced: rb(t.reduced),
    unchanged: rb(t.unchanged),
    no_old_figure: rb(t.no_old_figure),
  });
  const num = (w: string) => (/^\d+$/.test(w) ? Number(w) : 1e9);
  const compared = rows.filter((r) => r.change !== null);
  return {
    lastYear,
    holdings: rows.length,
    total: round(total),
    wards: [...wards.entries()]
      .sort((a, b) => num(a[0]) - num(b[0]) || a[0].localeCompare(b[0]))
      .map(([ward, t]) => ({ ward, ...round(t) })),
    biggestIncreases: [...compared]
      .sort((a, b) => b.change! - a.change!)
      .filter((r) => r.change! >= 1)
      .slice(0, 25),
    biggestReductions: [...compared]
      .sort((a, b) => a.change! - b.change!)
      .filter((r) => r.change! <= -1)
      .slice(0, 25),
  };
}
