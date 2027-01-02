import { pool } from "../config/db";
import { ApiError } from "../utils/ApiError";
import type { AdminTokenPayload } from "../types/admin.types";

/**
 * Survey status (Jan 2027): every holding needing a survey - the Property Survey Worklist and the old MIG holdings -
 * counted by the desk it waits at, surveyor by surveyor:
 *   surveyor   - still to be surveyed (or entry started, not submitted);
 *   sent_back  - sent back to the surveyor for correction;
 *   operator   - the surveyor sent its GPS + photo; the counter operator is to enter it (or correct it, sent back);
 *   tax_daroga / city_manager / deputy_commissioner / commissioner / other - entered, awaiting that officer;
 *   done       - approved (worklist) / finalized with an MNN- number (old MIG).
 * A holding still to be surveyed is counted against its ward's surveyor(s); one already surveyed against the surveyor
 * who surveyed it. For the Municipal Commissioner and the officers in the chain.
 */

const ROLES = ["commissioner", "deputy_commissioner", "city_manager", "tax_daroga"];

export type SurveyKind = "worklist" | "mig";
export const SURVEY_STAGES = [
  "surveyor",
  "sent_back",
  "operator",
  "tax_daroga",
  "city_manager",
  "deputy_commissioner",
  "commissioner",
  "other",
  "done",
] as const;
export type SurveyStage = (typeof SURVEY_STAGES)[number];

interface Item {
  kind: SurveyKind;
  holding_no: string | null;
  mig_number: string | null;
  owner_name: string | null;
  ward: string | null;
  stage: string;
  person: string | null;
  since: string | null;
}

// Latest open request of a holding (any purpose), and its open GPS + photo capture.
const OPEN_REQUEST = `
  LEFT JOIN LATERAL (
    SELECT d.id, d.status, d.purpose, d.current_stage, d.reported_by_display_name, d.reported_at,
           COALESCE((SELECT max(a.decided_at) FROM property_discrepancy_approvals a WHERE a.discrepancy_request_id = d.id), d.reported_at) AS at_desk_since,
           (SELECT sc.captured_by_name FROM survey_captures sc WHERE sc.request_id = d.id ORDER BY sc.id DESC LIMIT 1) AS captured_by
      FROM property_discrepancy_requests d
     WHERE d.holding_no = p.holding_no AND d.status IN ('pending', 'reverted') %PURPOSE%
     ORDER BY d.id DESC LIMIT 1) r ON TRUE
  LEFT JOIN LATERAL (
    SELECT sc.captured_by_name, sc.captured_at FROM survey_captures sc
     WHERE sc.holding_no = p.holding_no AND sc.status = 'with_operator' ORDER BY sc.id DESC LIMIT 1) c ON TRUE`;

const STAGE_CASE = `
  CASE WHEN r.status = 'pending' THEN COALESCE(r.current_stage, 'other')
       WHEN r.status = 'reverted' AND r.purpose = 'operator_survey' THEN 'operator'
       WHEN r.status = 'reverted' THEN 'sent_back'
       WHEN c.captured_by_name IS NOT NULL THEN 'operator'
       ELSE 'surveyor' END`;

const PERSON_OF_ENTRY = `COALESCE(r.captured_by, CASE WHEN r.purpose = 'operator_survey' THEN NULL ELSE r.reported_by_display_name END, c.captured_by_name)`;
const SINCE = `to_char(COALESCE(CASE WHEN r.status = 'pending' THEN r.at_desk_since END, r.at_desk_since, c.captured_at) AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD')`;

// The people who survey a ward: its Tax Surveyor, and for old MIG holdings also its MIG Surveyor.
const WARD_PEOPLE_MIG = `(SELECT string_agg(DISTINCT a.display_name, ' / ')
    FROM (SELECT surveyor_username AS u FROM tax_surveyor_wards WHERE ward = normalize_ward(%W%)
          UNION SELECT surveyor_username FROM mig_surveyor_wards WHERE ward = normalize_ward(%W%)) x
    JOIN admins a ON a.username = x.u AND a.active)`;

async function items(): Promise<Item[]> {
  const worklist = await pool.query<Item>(
    `SELECT 'worklist' AS kind, p.holding_no, NULL AS mig_number, p.owner_name, normalize_ward(p.ward) AS ward,
            ${STAGE_CASE} AS stage,
            COALESCE(${PERSON_OF_ENTRY}, (SELECT ws.display_name FROM ward_surveyor(p.ward) ws)) AS person,
            ${SINCE} AS since
       FROM properties p
       ${OPEN_REQUEST.replace("%PURPOSE%", "AND d.purpose IN ('survey', 'operator_survey')")}
      WHERE p.survey_status IS NOT NULL AND p.holding_no NOT LIKE 'MUNG-MIG-%'`,
  );
  // Old MIG holdings: approved records not yet taken up, and every MUNG-MIG- holding from a record still being entered.
  const mig = await pool.query<Item>(
    `SELECT 'mig' AS kind, NULL AS holding_no, r0.mig_number::text AS mig_number, r0.owner_name, normalize_ward(r0.ward) AS ward,
            'surveyor' AS stage, ${WARD_PEOPLE_MIG.replaceAll("%W%", "r0.ward")} AS person, NULL AS since
       FROM mig_records r0 WHERE r0.status = 'approved'
     UNION ALL
     SELECT 'mig', p.holding_no, m.mig_number::text, p.owner_name, normalize_ward(p.ward),
            ${STAGE_CASE},
            COALESCE(${PERSON_OF_ENTRY},
                     (SELECT a.display_name FROM admins a WHERE a.username = m.taken_up_by), m.taken_up_by,
                     ${WARD_PEOPLE_MIG.replaceAll("%W%", "p.ward")}),
            ${SINCE}
       FROM mig_records m JOIN properties p ON p.holding_no = m.holding_no
       ${OPEN_REQUEST.replace("%PURPOSE%", "")}
      WHERE m.status = 'taken_up'`,
  );
  // Done: worklist surveys approved; old MIG records finalized (credited to whoever surveyed them).
  const done = await pool.query<Item>(
    `SELECT 'worklist' AS kind, d.holding_no, NULL AS mig_number, p.owner_name, normalize_ward(p.ward) AS ward, 'done' AS stage,
            COALESCE((SELECT sc.captured_by_name FROM survey_captures sc WHERE sc.request_id = d.id LIMIT 1), d.reported_by_display_name) AS person,
            to_char(d.reviewed_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') AS since
       FROM property_discrepancy_requests d JOIN properties p ON p.holding_no = d.holding_no
      WHERE d.status = 'approved' AND d.purpose IN ('survey', 'operator_survey')
        AND d.holding_no NOT LIKE 'MNN-%' AND d.holding_no NOT LIKE 'MUNG-MIG-%'
     UNION ALL
     SELECT 'mig', m.holding_no, m.mig_number::text, m.owner_name, normalize_ward(m.ward), 'done',
            (SELECT COALESCE((SELECT sc.captured_by_name FROM survey_captures sc WHERE sc.request_id = d.id LIMIT 1), d.reported_by_display_name)
               FROM property_discrepancy_requests d WHERE d.holding_no = m.holding_no AND d.status = 'approved' ORDER BY d.id DESC LIMIT 1),
            to_char(m.updated_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD')
       FROM mig_records m WHERE m.status = 'finalized'`,
  );
  return [...worklist.rows, ...mig.rows, ...done.rows].map((i) => ({
    ...i,
    stage: (SURVEY_STAGES as readonly string[]).includes(i.stage) ? i.stage : "other",
  }));
}

const NOBODY = "No surveyor assigned";

export async function surveyStatus(u: AdminTokenPayload) {
  if (!ROLES.includes(u.role)) throw new ApiError(403, "Not allowed.");
  const all = await items();
  const blank = () => Object.fromEntries(SURVEY_STAGES.map((s) => [s, 0])) as Record<SurveyStage, number>;
  const out: Record<
    SurveyKind,
    { totals: Record<SurveyStage, number>; surveyors: { person: string; counts: Record<SurveyStage, number> }[] }
  > = {
    worklist: { totals: blank(), surveyors: [] },
    mig: { totals: blank(), surveyors: [] },
  };
  const oldest: Record<string, string | null> = {};
  for (const kind of ["worklist", "mig"] as const) {
    const byPerson = new Map<string, Record<SurveyStage, number>>();
    for (const i of all.filter((x) => x.kind === kind)) {
      const person = i.person || NOBODY;
      const c = byPerson.get(person) ?? blank();
      c[i.stage as SurveyStage]++;
      out[kind].totals[i.stage as SurveyStage]++;
      byPerson.set(person, c);
      if (i.stage !== "done" && i.since) {
        const key = `${kind}:${i.stage}`;
        if (!oldest[key] || i.since < oldest[key]!) oldest[key] = i.since;
      }
    }
    out[kind].surveyors = [...byPerson.entries()]
      .map(([person, counts]) => ({ person, counts }))
      .sort((a, b) => (a.person === NOBODY ? 1 : b.person === NOBODY ? -1 : a.person.localeCompare(b.person)));
  }
  return { ...out, oldestSince: oldest };
}

/** The holdings behind one count: kind, stage and (optionally) surveyor. */
export async function surveyStatusList(u: AdminTokenPayload, kind: SurveyKind, stage: SurveyStage, person?: string) {
  if (!ROLES.includes(u.role)) throw new ApiError(403, "Not allowed.");
  const list = (await items())
    .filter((i) => i.kind === kind && i.stage === stage && (person === undefined || (i.person || NOBODY) === person))
    .sort(
      (a, b) => (a.since ?? "9").localeCompare(b.since ?? "9") || (a.ward ?? "").localeCompare(b.ward ?? "", undefined, { numeric: true }),
    );
  return { total: list.length, rows: list.slice(0, 1000) };
}
