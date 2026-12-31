import { pool } from "../config/db";
import { collectorWardScope } from "../middleware/collectorWardGuard";
import type { AdminTokenPayload } from "../types/admin.types";

/**
 * Property Survey Worklist (Dec 2026). Holdings whose area / floors are not properly on record (survey_status set) are
 * given automatically to the Tax Surveyor of their ward (tax_surveyor_wards); the surveyor enters the survey - full
 * details with every floor - and it goes to the Tax Daroga (property_discrepancy_requests, purpose 'survey').
 *
 *  - to_survey:       waiting for the surveyor - not yet surveyed, sent back by the Tax Daroga, or visited earlier
 *                     (the old "record survey" step) with the details still to be entered;
 *  - with_tax_daroga: surveyed, waiting for the Tax Daroga's check / approval.
 * A Tax Surveyor sees only his wards; a Tax Collector only his.
 */
export type WorklistTab = "to_survey" | "with_tax_daroga";

export interface WorklistRow {
  holding_no: string;
  owner_name: string;
  address: string | null;
  ward: string | null;
  old_holding_no: string | null;
  survey_status: "to_be_surveyed" | "surveyed";
  resurvey_required: boolean;
  resurvey_reason: string | null;
  /** The ward's Tax Surveyor - the holding's surveyor. */
  assigned_surveyor: string | null;
  assigned_surveyor_code: string | null;
  assigned_surveyor_username: string | null;
  /** to_survey rows: 'new' | 'sent_back' | 'visited_earlier'; with_tax_daroga rows: 'with_tax_daroga' (under approval)
   *  or 'with_operator' (GPS + photo forwarded to the counter operator for entry). */
  state: "new" | "sent_back" | "visited_earlier" | "with_tax_daroga" | "with_operator";
  request_id: number | null;
  revert_comment: string | null;
  reverted_by: string | null;
  surveyed_by: string | null;
  surveyed_at: string | null;
}

const BASE = `
  SELECT p.holding_no, p.owner_name, p.address, normalize_ward(p.ward) AS ward, p.old_holding_no, p.survey_status,
         COALESCE(p.resurvey_required, FALSE) AS resurvey_required, p.resurvey_reason,
         ws.display_name AS assigned_surveyor, ws.username AS assigned_surveyor_username,
         COALESCE(NULLIF(btrim(ad.tax_collector_code), ''), ws.username) AS assigned_surveyor_code,
         CASE WHEN r.status = 'pending' THEN 'with_tax_daroga'
              -- GPS + photo forwarded to the counter operator (migration 234); an operator entry sent back stays there
              WHEN r.status = 'reverted' AND r.purpose = 'operator_survey' THEN 'with_operator'
              WHEN r.status = 'reverted' THEN 'sent_back'
              WHEN EXISTS (SELECT 1 FROM survey_captures sc WHERE sc.holding_no = p.holding_no AND sc.status = 'with_operator') THEN 'with_operator'
              WHEN p.survey_status = 'surveyed' THEN 'visited_earlier'
              ELSE 'new' END AS state,
         r.id AS request_id, r.revert_comment, r.reverted_by,
         COALESCE(r.reported_by_display_name, p.surveyor_name) AS surveyed_by,
         to_char(COALESCE(r.reported_at, p.survey_date::timestamptz) AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') AS surveyed_at
    FROM properties p
    LEFT JOIN LATERAL (SELECT * FROM ward_surveyor(p.ward)) ws ON TRUE
    LEFT JOIN admins ad ON ad.username = ws.username
    LEFT JOIN LATERAL (
      SELECT d.id, d.status, d.purpose, d.revert_comment, d.reverted_by, d.reported_by_display_name, d.reported_at
        FROM property_discrepancy_requests d
       WHERE d.holding_no = p.holding_no AND d.purpose IN ('survey', 'operator_survey') AND d.status IN ('pending', 'reverted')
       ORDER BY d.id DESC LIMIT 1) r ON TRUE
   WHERE p.survey_status IS NOT NULL AND p.holding_no NOT LIKE 'MUNG-MIG-%'`;

/** The wards the officer may see: a Tax Surveyor's own wards, a Tax Collector's own; null = all. */
async function scopeFor(admin: AdminTokenPayload | undefined): Promise<string[] | null> {
  if (admin?.role === "tax_surveyor") {
    const { rows } = await pool.query<{ ward: string }>("SELECT ward FROM tax_surveyor_wards WHERE surveyor_username = $1", [
      admin.username,
    ]);
    return rows.map((r) => r.ward);
  }
  return collectorWardScope(admin);
}

export async function listSurveyWorklist(admin: AdminTokenPayload | undefined, tab: WorklistTab): Promise<WorklistRow[]> {
  const scope = await scopeFor(admin);
  const params: unknown[] = [];
  let where =
    tab === "with_tax_daroga" ? "state IN ('with_tax_daroga', 'with_operator')" : "state NOT IN ('with_tax_daroga', 'with_operator')";
  if (scope) {
    params.push(scope);
    where += ` AND ward = ANY($1::text[])`;
  }
  const { rows } = await pool.query<WorklistRow>(
    `SELECT * FROM (${BASE}) w WHERE ${where}
      ORDER BY (state = 'sent_back') DESC, NULLIF(regexp_replace(COALESCE(ward, ''), '[^0-9]', '', 'g'), '')::int NULLS LAST,
               NULLIF(regexp_replace(COALESCE(old_holding_no, ''), '[^0-9]', '', 'g'), '')::bigint NULLS LAST, holding_no`,
    params,
  );
  return rows;
}

/** Pending counts for the dashboard button: the surveyor's holdings to survey (sent back among them) and those with the Tax Daroga. */
export async function surveyWorklistCounts(admin: AdminTokenPayload | undefined) {
  const scope = await scopeFor(admin);
  const { rows } = await pool.query<{ to_survey: number; sent_back: number; with_tax_daroga: number }>(
    `SELECT count(*) FILTER (WHERE state NOT IN ('with_tax_daroga', 'with_operator'))::int AS to_survey,
            count(*) FILTER (WHERE state = 'sent_back')::int AS sent_back,
            count(*) FILTER (WHERE state IN ('with_tax_daroga', 'with_operator'))::int AS with_tax_daroga
       FROM (${BASE}) w ${scope ? "WHERE ward = ANY($1::text[])" : ""}`,
    scope ? [scope] : [],
  );
  const r = rows[0] ?? { to_survey: 0, sent_back: 0, with_tax_daroga: 0 };
  return { toSurvey: r.to_survey, sentBack: r.sent_back, withTaxDaroga: r.with_tax_daroga };
}
