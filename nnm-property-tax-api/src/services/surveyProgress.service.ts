import { pool } from "../config/db";
import { ApiError } from "../utils/ApiError";
import type { AdminTokenPayload } from "../types/admin.types";

/**
 * Survey progress (Dec 2026): every MIG survey entry - the details entered for an old (MUNG-MIG-) holding by the MIG
 * Surveyor / Tax Surveyor / Tax Collector - counted by the desk it waits at, ward by ward, with how long the oldest has
 * been waiting there. Covers every MUNG-MIG- holding (from an Old Records (MIG) record or an earlier direct upload),
 * plus the old records still to be entered. For the Municipal Commissioner and the officers in the chain.
 */

const ROLES = ["commissioner", "deputy_commissioner", "city_manager", "tax_daroga"];

export interface SurveyProgressRow {
  ward: string;
  toEnter: number;
  notSubmitted: number;
  withTaxDaroga: number;
  withCityManager: number;
  withOther: number;
  sentBack: number;
  finalized: number;
}

export async function surveyProgress(u: AdminTokenPayload) {
  if (!ROLES.includes(u.role)) throw new ApiError(403, "Not allowed.");
  const { rows } = await pool.query<SurveyProgressRow & { ward: string | null }>(
    `WITH entries AS (
       SELECT DISTINCT ON (d.holding_no) d.holding_no, d.status, d.current_stage, normalize_ward(p.ward) AS ward
         FROM property_discrepancy_requests d JOIN properties p ON p.holding_no = d.holding_no
        WHERE d.holding_no LIKE 'MUNG-MIG-%' AND d.status IN ('pending', 'reverted')
        ORDER BY d.holding_no, d.id DESC
     ), started AS (
       SELECT normalize_ward(r.ward) AS ward FROM mig_records r
        WHERE r.status = 'taken_up' AND NOT EXISTS (SELECT 1 FROM entries e WHERE e.holding_no = r.holding_no)
     ), to_enter AS (
       SELECT normalize_ward(ward) AS ward FROM mig_records WHERE status = 'approved'
     ), finalized AS (
       SELECT normalize_ward(ward) AS ward FROM mig_records WHERE status = 'finalized'
     ), all_wards AS (
       SELECT ward FROM entries UNION SELECT ward FROM started UNION SELECT ward FROM to_enter UNION SELECT ward FROM finalized
     )
     SELECT COALESCE(w.ward, '-') AS ward,
            (SELECT count(*) FROM to_enter t WHERE t.ward IS NOT DISTINCT FROM w.ward)::int AS "toEnter",
            (SELECT count(*) FROM started s WHERE s.ward IS NOT DISTINCT FROM w.ward)::int AS "notSubmitted",
            (SELECT count(*) FROM entries e WHERE e.ward IS NOT DISTINCT FROM w.ward AND e.status = 'pending' AND e.current_stage = 'tax_daroga')::int AS "withTaxDaroga",
            (SELECT count(*) FROM entries e WHERE e.ward IS NOT DISTINCT FROM w.ward AND e.status = 'pending' AND e.current_stage = 'city_manager')::int AS "withCityManager",
            (SELECT count(*) FROM entries e WHERE e.ward IS NOT DISTINCT FROM w.ward AND e.status = 'pending'
                AND e.current_stage NOT IN ('tax_daroga', 'city_manager'))::int AS "withOther",
            (SELECT count(*) FROM entries e WHERE e.ward IS NOT DISTINCT FROM w.ward AND e.status = 'reverted')::int AS "sentBack",
            (SELECT count(*) FROM finalized f WHERE f.ward IS NOT DISTINCT FROM w.ward)::int AS finalized
       FROM all_wards w
      ORDER BY (substring(w.ward from '^[0-9]+'))::int NULLS LAST, w.ward`,
  );
  // How long the oldest entry has waited at each desk (since it reached that desk).
  const { rows: age } = await pool.query<{ stage: string; n: number; oldest_days: number | null }>(
    `SELECT d.current_stage AS stage, count(*)::int AS n,
            floor(EXTRACT(EPOCH FROM now() - min(GREATEST(d.reported_at,
              COALESCE((SELECT max(a.decided_at) FROM property_discrepancy_approvals a WHERE a.discrepancy_request_id = d.id), d.reported_at)))) / 86400)::int AS oldest_days
       FROM property_discrepancy_requests d
      WHERE d.holding_no LIKE 'MUNG-MIG-%' AND d.status = 'pending'
      GROUP BY 1`,
  );
  const sum = (k: keyof SurveyProgressRow) => rows.reduce((s, r) => s + Number(r[k] ?? 0), 0);
  return {
    wards: rows,
    totals: {
      toEnter: sum("toEnter"),
      notSubmitted: sum("notSubmitted"),
      withTaxDaroga: sum("withTaxDaroga"),
      withCityManager: sum("withCityManager"),
      withOther: sum("withOther"),
      sentBack: sum("sentBack"),
      finalized: sum("finalized"),
    },
    oldestDays: Object.fromEntries(age.map((a) => [a.stage, a.oldest_days])) as Record<string, number | null>,
  };
}
