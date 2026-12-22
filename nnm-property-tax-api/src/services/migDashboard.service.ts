import { pool } from "../config/db";
import { ApiError } from "../utils/ApiError";
import { normalizeWard } from "../utils/ward";
import { FIELD_VIEW_ROLES, fieldWardScope, migNo } from "./migRecord.service";
import type { AdminTokenPayload } from "../types/admin.types";

/**
 * Old Records dashboard (Dec 2026) - the three kinds of old holding in one place, with the list behind every count:
 *  - MIG:      approved old records not yet taken up for survey (mig_records 'approved');
 *  - MUNG-MIG: old holdings being surveyed - every MUNG-MIG- holding (from an Old Records record or the earlier direct
 *              upload), at the desk its latest details entry waits at: not yet submitted, Tax Daroga, City Manager,
 *              another desk (older chain), or sent back;
 *  - MNN:      survey completed - finally approved and renumbered to MNN- (migrated_holding_surveys 'finalized').
 * Field staff see only their wards (as on the Old Records list).
 */

export type MungStage = "not_submitted" | "tax_daroga" | "city_manager" | "other" | "sent_back";
export type DashCategory = "mig" | "mung" | "mnn";

const PAGE = 50;
const WARD_NUM = (col: string) => `NULLIF(regexp_replace(COALESCE(${col}, ''), '[^0-9]', '', 'g'), '')::int`;

/** One row per MUNG-MIG- holding: its ward, owner, and where its details entry stands (and since when). */
const MUNG_CTE = `
  mung AS (
    SELECT p.holding_no, normalize_ward(p.ward) AS ward, p.owner_name, p.old_holding_no, p.old_pid,
           e.id AS entry_id, e.current_stage, e.reported_by_display_name AS entered_by,
           CASE WHEN e.status = 'pending' AND e.current_stage = 'tax_daroga' THEN 'tax_daroga'
                WHEN e.status = 'pending' AND e.current_stage = 'city_manager' THEN 'city_manager'
                WHEN e.status = 'pending' THEN 'other'
                WHEN e.status = 'reverted' THEN 'sent_back'
                ELSE 'not_submitted' END AS stage,
           CASE WHEN e.status = 'pending' THEN GREATEST(e.reported_at,
                       COALESCE((SELECT max(a.decided_at) FROM property_discrepancy_approvals a WHERE a.discrepancy_request_id = e.id), e.reported_at))
                WHEN e.status = 'reverted' THEN COALESCE(e.reverted_at, e.reported_at)
                ELSE COALESCE(r.taken_up_at, s.created_date) END AS since,
           e.revert_comment, e.reverted_by
      FROM properties p
      LEFT JOIN migrated_holding_surveys s ON s.holding_no = p.holding_no
      LEFT JOIN LATERAL (SELECT taken_up_at FROM mig_records r WHERE r.holding_no = p.holding_no ORDER BY r.id DESC LIMIT 1) r ON TRUE
      LEFT JOIN LATERAL (
        SELECT d.* FROM property_discrepancy_requests d
         WHERE d.holding_no = p.holding_no AND d.status IN ('pending', 'reverted')
         ORDER BY d.id DESC LIMIT 1) e ON TRUE
     WHERE p.holding_no LIKE 'MUNG-MIG-%' AND s.status IS DISTINCT FROM 'already_registered'
  )`;

const MIG_CTE = `
  mig AS (
    SELECT r.id, r.mig_number, normalize_ward(r.ward) AS ward, r.owner_name, r.old_holding_no, r.old_pid, r.last_payment_year, r.approved_at
      FROM mig_records r WHERE r.status = 'approved'
  )`;

const MNN_CTE = `
  mnn AS (
    SELECT s.holding_no, normalize_ward(p.ward) AS ward, p.owner_name, p.old_holding_no, p.old_pid,
           s.final_verified_by_display_name AS approved_by, s.final_verified_at AS approved_at,
           (SELECT substring(ev.notes from 'Renumbered from (\\S+) to') FROM migrated_holding_survey_events ev
             WHERE ev.holding_no = s.holding_no AND ev.event_type = 'renumbered_to_mnn' ORDER BY ev.id DESC LIMIT 1) AS former_no
      FROM migrated_holding_surveys s JOIN properties p ON p.holding_no = s.holding_no
     WHERE s.status = 'finalized'
  )`;

function scopeParams(scope: string[] | null, ward?: string) {
  const params: unknown[] = [];
  let where = "TRUE";
  if (ward) {
    const w = normalizeWard(ward);
    if (scope && !scope.includes(w)) throw new ApiError(403, "That ward is not assigned to you.");
    params.push(w);
    where = `ward = $${params.length}`;
  } else if (scope) {
    params.push(scope);
    where = `ward = ANY($${params.length}::text[])`;
  }
  return { params, where };
}

async function viewer(u: AdminTokenPayload) {
  if (!(FIELD_VIEW_ROLES as readonly string[]).includes(u.role)) throw new ApiError(403, "Not allowed.");
  return fieldWardScope(u);
}

export interface DashWardRow {
  ward: string;
  mig: number;
  notSubmitted: number;
  taxDaroga: number;
  cityManager: number;
  other: number;
  sentBack: number;
  mnn: number;
}

/** Counts: totals, ward by ward, and how long the oldest holding has waited at each MUNG-MIG stage. */
export async function migDashboardSummary(u: AdminTokenPayload) {
  const scope = await viewer(u);
  const { params, where } = scopeParams(scope);
  const { rows } = await pool.query<DashWardRow>(
    `WITH ${MIG_CTE}, ${MUNG_CTE}, ${MNN_CTE},
     m AS (SELECT COALESCE(ward, '-') AS ward, 'mig' AS k FROM mig UNION ALL SELECT COALESCE(ward, '-'), stage FROM mung
           UNION ALL SELECT COALESCE(ward, '-'), 'mnn' FROM mnn)
     SELECT ward,
            count(*) FILTER (WHERE k = 'mig')::int AS mig,
            count(*) FILTER (WHERE k = 'not_submitted')::int AS "notSubmitted",
            count(*) FILTER (WHERE k = 'tax_daroga')::int AS "taxDaroga",
            count(*) FILTER (WHERE k = 'city_manager')::int AS "cityManager",
            count(*) FILTER (WHERE k = 'other')::int AS other,
            count(*) FILTER (WHERE k = 'sent_back')::int AS "sentBack",
            count(*) FILTER (WHERE k = 'mnn')::int AS mnn
       FROM m WHERE ${where}
      GROUP BY ward ORDER BY ${WARD_NUM("ward")} NULLS LAST, ward`,
    params,
  );
  const { rows: age } = await pool.query<{ stage: MungStage; oldest_days: number | null }>(
    `WITH ${MUNG_CTE}
     SELECT stage, floor(EXTRACT(EPOCH FROM now() - min(since)) / 86400)::int AS oldest_days FROM mung WHERE ${where} GROUP BY 1`,
    params,
  );
  const sum = (k: keyof DashWardRow) => rows.reduce((s, r) => s + Number(r[k] ?? 0), 0);
  const mung = {
    notSubmitted: sum("notSubmitted"),
    taxDaroga: sum("taxDaroga"),
    cityManager: sum("cityManager"),
    other: sum("other"),
    sentBack: sum("sentBack"),
  };
  return {
    totals: {
      mig: sum("mig"),
      mung: { total: Object.values(mung).reduce((a, b) => a + b, 0), ...mung },
      mnn: sum("mnn"),
    },
    wards: rows,
    oldestDays: Object.fromEntries(age.map((a) => [a.stage, a.oldest_days])) as Partial<Record<MungStage, number | null>>,
    scoped: !!scope,
  };
}

export interface DashListRow {
  holdingNo: string | null;
  formerNo: string | null;
  ward: string | null;
  ownerName: string | null;
  oldHoldingNo: string | null;
  oldPid: string | null;
  stage: MungStage | null;
  /** The desk for an entry at another desk (older chain). */
  stageDetail: string | null;
  enteredBy: string | null;
  note: string | null;
  /** Waiting since (MUNG-MIG) / approved on (MIG, MNN). */
  since: string | null;
  days: number | null;
  by: string | null;
}

/** The holdings behind a count: one category (and, for MUNG-MIG, one stage), ward and search, 50 a page. */
export async function migDashboardList(
  u: AdminTokenPayload,
  f: { category?: string; stage?: string; ward?: string; q?: string; page?: number; all?: boolean },
) {
  const scope = await viewer(u);
  const category: DashCategory = f.category === "mig" || f.category === "mnn" ? f.category : "mung";
  const { params, where } = scopeParams(scope, f.ward);
  const cond = [where];
  if (category === "mung" && f.stage && ["not_submitted", "tax_daroga", "city_manager", "other", "sent_back"].includes(f.stage)) {
    params.push(f.stage);
    cond.push(`stage = $${params.length}`);
  }
  const q = (f.q ?? "").trim();
  if (q) {
    params.push(`%${q.replace(/[%_\\]/g, (c) => `\\${c}`)}%`);
    const n = `$${params.length}`;
    cond.push(
      category === "mig"
        ? `(owner_name ILIKE ${n} OR old_holding_no ILIKE ${n} OR old_pid ILIKE ${n} OR ('MIG-' || lpad(mig_number::text, 6, '0')) ILIKE ${n})`
        : category === "mnn"
          ? `(holding_no ILIKE ${n} OR former_no ILIKE ${n} OR owner_name ILIKE ${n} OR old_holding_no ILIKE ${n} OR old_pid ILIKE ${n})`
          : `(holding_no ILIKE ${n} OR owner_name ILIKE ${n} OR old_holding_no ILIKE ${n} OR old_pid ILIKE ${n})`,
    );
  }
  const w = cond.join(" AND ");
  const cte = category === "mig" ? MIG_CTE : category === "mnn" ? MNN_CTE : MUNG_CTE;
  const src = category;
  const order =
    category === "mung"
      ? `since ASC NULLS LAST, holding_no`
      : `${WARD_NUM("ward")} NULLS LAST, ward, ${WARD_NUM("old_holding_no")} NULLS LAST, old_holding_no`;
  const page = Math.max(1, f.page ?? 1);
  const limit = f.all ? "LIMIT 20000" : `LIMIT ${PAGE} OFFSET ${(page - 1) * PAGE}`;
  const [{ rows: cnt }, { rows }] = await Promise.all([
    pool.query<{ n: number }>(`WITH ${cte} SELECT count(*)::int AS n FROM ${src} WHERE ${w}`, params),
    pool.query<Record<string, unknown>>(`WITH ${cte} SELECT * FROM ${src} WHERE ${w} ORDER BY ${order} ${limit}`, params),
  ]);
  const day = (d: unknown) => (d instanceof Date ? d : null);
  const days = (d: Date | null) => (d ? Math.floor((Date.now() - d.getTime()) / 86400000) : null);
  const list: DashListRow[] = rows.map((r) => {
    const s = (k: string) => (r[k] === null || r[k] === undefined ? null : String(r[k]));
    if (category === "mig") {
      const at = day(r.approved_at);
      return {
        holdingNo: r.mig_number !== null ? migNo(r.mig_number as number) : null,
        formerNo: null,
        ward: s("ward"),
        ownerName: s("owner_name"),
        oldHoldingNo: s("old_holding_no"),
        oldPid: s("old_pid"),
        stage: null,
        stageDetail: null,
        enteredBy: null,
        note: s("last_payment_year") ? `Last paid ${s("last_payment_year")}` : null,
        since: at?.toISOString() ?? null,
        days: days(at),
        by: null,
      };
    }
    if (category === "mnn") {
      const at = day(r.approved_at);
      return {
        holdingNo: s("holding_no"),
        formerNo: s("former_no"),
        ward: s("ward"),
        ownerName: s("owner_name"),
        oldHoldingNo: s("old_holding_no"),
        oldPid: s("old_pid"),
        stage: null,
        stageDetail: null,
        enteredBy: null,
        note: null,
        since: at?.toISOString() ?? null,
        days: days(at),
        by: s("approved_by"),
      };
    }
    const at = day(r.since);
    return {
      holdingNo: s("holding_no"),
      formerNo: null,
      ward: s("ward"),
      ownerName: s("owner_name"),
      oldHoldingNo: s("old_holding_no"),
      oldPid: s("old_pid"),
      stage: s("stage") as MungStage,
      stageDetail: s("stage") === "other" ? s("current_stage") : null,
      enteredBy: s("entered_by"),
      note: s("stage") === "sent_back" ? [s("reverted_by"), s("revert_comment")].filter(Boolean).join(": ") || null : null,
      since: at?.toISOString() ?? null,
      days: days(at),
      by: null,
    };
  });
  return { category, rows: list, total: cnt[0]?.n ?? 0, page, pageSize: PAGE };
}

// ---------------------------------------------------------------------------
// Surveyor report: date-wise surveys submitted by each surveyor and what the next levels did, and what is pending now
// ---------------------------------------------------------------------------

/** Every details entry made on an old (MUNG-MIG-) holding - including those since approved and renumbered to MNN-. */
const ENTRIES_CTE = `
  entries AS (
    SELECT d.id, d.status, d.reported_by_display_name AS surveyor, normalize_ward(p.ward) AS ward
      FROM property_discrepancy_requests d
      JOIN properties p ON p.holding_no = d.holding_no
      LEFT JOIN migrated_holding_surveys s ON s.holding_no = d.holding_no
     WHERE d.holding_no LIKE 'MUNG-MIG-%'
        OR (s.status = 'finalized' AND d.reported_at <= COALESCE(s.final_verified_at, now()))
  )`;

export interface SurveyorDayRow {
  date: string;
  officer: string;
  role: string;
  submitted: number;
  resubmitted: number;
  forwarded: number;
  finalApproved: number;
  sentBack: number;
  rejected: number;
}
export interface SurveyorRow {
  surveyor: string;
  submitted: number;
  resubmitted: number;
  forwarded: number;
  finalApproved: number;
  sentBack: number;
  rejected: number;
  pendingNotSubmitted: number;
  pendingSentBack: number;
  withTaxDaroga: number;
  withCityManager: number;
  withOther: number;
}

const ymd = /^\d{4}-\d{2}-\d{2}$/;

export async function migSurveyorReport(u: AdminTokenPayload, f: { from?: string; to?: string; ward?: string }) {
  const scope = await viewer(u);
  const today = new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10);
  const to = f.to && ymd.test(f.to) ? f.to : today;
  const from = f.from && ymd.test(f.from) ? f.from : new Date(Date.parse(to) - 29 * 86400000).toISOString().slice(0, 10);
  if (from > to) throw ApiError.badRequest("The From date is after the To date.");
  if (Date.parse(to) - Date.parse(from) > 366 * 86400000) throw ApiError.badRequest("Choose a range of at most one year.");
  const { params, where } = scopeParams(scope, f.ward);
  params.push(from, to);
  const pf = `$${params.length - 1}`;
  const pt = `$${params.length}`;

  // Each logged action on those entries in the range, classified. The first 'submitted' of an entry is the survey; later
  // ones are resubmissions after correction. An approval is "final" when it closed the entry (approved, nothing after it).
  const ACTS = `
    acts AS (
      SELECT (a.decided_at AT TIME ZONE 'Asia/Kolkata')::date AS day, a.admin_display_name AS officer, a.stage, e.surveyor,
             CASE WHEN a.decision = 'submitted' THEN
                    CASE WHEN a.id = (SELECT min(x.id) FROM property_discrepancy_approvals x WHERE x.discrepancy_request_id = a.discrepancy_request_id AND x.decision = 'submitted')
                         THEN 'submitted' ELSE 'resubmitted' END
                  WHEN a.decision IN ('approved', 'edited_and_forwarded') THEN
                    CASE WHEN e.status = 'approved' AND a.id = (SELECT max(x.id) FROM property_discrepancy_approvals x WHERE x.discrepancy_request_id = a.discrepancy_request_id)
                         THEN 'final' ELSE 'forwarded' END
                  WHEN a.decision = 'reverted' THEN 'sent_back'
                  ELSE a.decision END AS kind
        FROM property_discrepancy_approvals a JOIN entries e ON e.id = a.discrepancy_request_id
       WHERE ${where}
         AND a.decided_at >= ((${pf}::date)::timestamp AT TIME ZONE 'Asia/Kolkata')
         AND a.decided_at <  (((${pt}::date) + 1)::timestamp AT TIME ZONE 'Asia/Kolkata')
    )`;
  const COUNTS = `count(*) FILTER (WHERE kind = 'submitted')::int AS submitted,
                  count(*) FILTER (WHERE kind = 'resubmitted')::int AS resubmitted,
                  count(*) FILTER (WHERE kind = 'forwarded')::int AS forwarded,
                  count(*) FILTER (WHERE kind = 'final')::int AS "finalApproved",
                  count(*) FILTER (WHERE kind = 'sent_back')::int AS "sentBack",
                  count(*) FILTER (WHERE kind = 'rejected')::int AS rejected`;

  const [{ rows: days }, { rows: bySurveyor }, { rows: pending }] = await Promise.all([
    // Date-wise, by the officer who acted (the surveyor for submissions; the Tax Daroga / City Manager for the rest).
    pool.query<SurveyorDayRow>(
      `WITH ${ENTRIES_CTE}, ${ACTS}
       SELECT to_char(day, 'YYYY-MM-DD') AS date, officer,
              CASE WHEN kind IN ('submitted', 'resubmitted') THEN 'surveyor' ELSE stage END AS role, ${COUNTS}
         FROM acts GROUP BY day, officer, 3 ORDER BY day DESC, 3, officer`,
      params,
    ),
    // The same actions credited to the surveyor whose survey it was.
    pool.query<SurveyorRow>(
      `WITH ${ENTRIES_CTE}, ${ACTS}
       SELECT COALESCE(surveyor, '-') AS surveyor, ${COUNTS} FROM acts GROUP BY 1`,
      params,
    ),
    // Pending now (whatever the dates), by surveyor: not yet submitted (who took it up / has it open), sent back to them,
    // and their surveys waiting with the Tax Daroga / City Manager.
    pool.query<{ surveyor: string; stage: MungStage; n: number }>(
      `WITH ${MUNG_CTE},
       who AS (
         SELECT m.stage, m.ward,
                CASE WHEN m.stage <> 'not_submitted' THEN m.entered_by
                     ELSE COALESCE(
                       (SELECT COALESCE(ad.display_name, sd.created_by) FROM survey_drafts sd LEFT JOIN admins ad ON ad.username = sd.created_by
                         WHERE sd.holding_no = m.holding_no AND sd.status = 'draft' ORDER BY sd.updated_at DESC LIMIT 1),
                       (SELECT r.taken_up_by FROM mig_records r WHERE r.holding_no = m.holding_no ORDER BY r.id DESC LIMIT 1)) END AS surveyor
           FROM mung m
       )
       SELECT COALESCE(surveyor, 'Not taken up by anyone') AS surveyor, stage, count(*)::int AS n
         FROM who WHERE ${where} GROUP BY 1, 2`,
      params.slice(0, params.length - 2),
    ),
  ]);

  const map = new Map<string, SurveyorRow>();
  const get = (name: string) => {
    let r = map.get(name);
    if (!r) {
      r = {
        surveyor: name,
        submitted: 0,
        resubmitted: 0,
        forwarded: 0,
        finalApproved: 0,
        sentBack: 0,
        rejected: 0,
        pendingNotSubmitted: 0,
        pendingSentBack: 0,
        withTaxDaroga: 0,
        withCityManager: 0,
        withOther: 0,
      };
      map.set(name, r);
    }
    return r;
  };
  for (const r of bySurveyor) Object.assign(get(r.surveyor), { ...r, surveyor: r.surveyor });
  for (const p of pending) {
    const r = get(p.surveyor);
    if (p.stage === "not_submitted") r.pendingNotSubmitted += p.n;
    else if (p.stage === "sent_back") r.pendingSentBack += p.n;
    else if (p.stage === "tax_daroga") r.withTaxDaroga += p.n;
    else if (p.stage === "city_manager") r.withCityManager += p.n;
    else r.withOther += p.n;
  }
  const surveyors = [...map.values()].sort(
    (a, b) =>
      b.pendingNotSubmitted + b.pendingSentBack - (a.pendingNotSubmitted + a.pendingSentBack) ||
      b.submitted - a.submitted ||
      a.surveyor.localeCompare(b.surveyor),
  );
  return { from, to, days, surveyors };
}
