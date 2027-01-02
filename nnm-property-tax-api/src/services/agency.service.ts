import { pool } from "../config/db";
import { ApiError } from "../utils/ApiError";
import { generateDemandNotice, getDemandNoticeForReprint } from "./demandNotice.service";

// ---------------------------------------------------------------------------
// Agency Project Manager reports
// ---------------------------------------------------------------------------

export type ReportPeriod = "daily" | "weekly" | "monthly" | "annual";

export interface ReportFilters {
  period: ReportPeriod;
  /** Inclusive, YYYY-MM-DD, Indian calendar dates. */
  from: string;
  to: string;
  ward?: string;
  /** Tax Collector login username. */
  collector?: string;
  /** When set, the report covers only these wards (a Tax Collector sees just their assigned wards). */
  wardScope?: string[];
  /** A Tax Collector viewing the report: collector-wise figures (collection above all) are limited to their own work. */
  selfCollector?: string;
}

interface Tally {
  count: number;
  amount: number;
  count2: number;
  /** Collection only: the part of `amount` that is the solid waste user charge, and other charges (water, boring,
   *  penal charge, form fee ...). The rest is holding tax (with its late fee, net of rebate). */
  userCharge?: number;
  otherCharges?: number;
}

export interface SeriesPoint extends Tally {
  bucket: string;
}
export interface WardRow extends Tally {
  ward: string;
}
export interface CollectorRow extends Tally {
  username: string | null;
  name: string;
  /** The wards this collector's items were in (for the Excel). */
  wards?: string[];
}
/** One period in one ward (for the Excel's date & ward sheets). */
export interface PeriodWardRow extends Tally {
  bucket: string;
  ward: string;
}
export interface DatasetReport {
  total: Tally;
  series: SeriesPoint[];
  byWard: WardRow[];
  byCollector: CollectorRow[];
  /** Collection issues by type; for collection, the payment-mode-wise split (count and amount). */
  byType?: { type: string; count: number; amount: number; userCharge?: number; otherCharges?: number }[];
  /** Ward x Tax Collector x payment mode, one row each (Dec 2026 - the single collection table). */
  breakdown?: BreakdownRow[];
  /** Period x ward, one row each (Dec 2026 - the ward on the daily / weekly ... sheets). */
  seriesByWard?: PeriodWardRow[];
}

interface DatasetConfig {
  from: string;
  where: string;
  ts: string;
  ward: string;
  /** SQL for the Tax Collector's login username, or null when the dataset has no collector dimension. */
  collUser: string | null;
  collName: string;
  amount?: string;
  /** Second count, e.g. open flags or notices already delivered. */
  count2?: string;
  /** Collection: the solid waste user charge and the other charges within `amount`. */
  userChargeAmount?: string;
  otherChargesAmount?: string;
  typeExpr?: string;
  fillWards: boolean;
  fillCollectors: boolean;
}

function bucketSql(period: ReportPeriod, tsExpr: string): string {
  const t = `(${tsExpr} AT TIME ZONE 'Asia/Kolkata')`;
  switch (period) {
    case "daily":
      return `to_char(${t}, 'YYYY-MM-DD')`;
    case "weekly":
      return `to_char(date_trunc('week', ${t}), 'YYYY-MM-DD')`;
    case "monthly":
      return `to_char(${t}, 'YYYY-MM')`;
    case "annual": {
      const fy = `to_char(${t} - interval '3 months', 'YYYY')`;
      return `(${fy} || '-' || lpad((((${fy})::int + 1) % 100)::text, 2, '0'))`;
    }
  }
}

function compareWards(a: string, b: string): number {
  const na = Number(a);
  const nb = Number(b);
  if (!Number.isNaN(na) && !Number.isNaN(nb)) return na - nb;
  return a.localeCompare(b);
}

/** Indian calendar date (YYYY-MM-DD) for "now" shifted by `daysBack`. */
export function indianDate(daysBack = 0): string {
  const ist = new Date(Date.now() + 5.5 * 3600 * 1000 - daysBack * 86400 * 1000);
  return ist.toISOString().slice(0, 10);
}

export function defaultRangeFor(period: ReportPeriod): { from: string; to: string } {
  const days = period === "daily" ? 29 : period === "weekly" ? 83 : period === "monthly" ? 364 : 365 * 5 - 1;
  return { from: indianDate(days), to: indianDate(0) };
}

export interface BreakdownRow {
  ward: string;
  collectorUsername: string | null;
  collectorName: string;
  mode: string;
  count: number;
  amount: number;
  userCharge: number;
  otherCharges: number;
}

/** The date range, ward and Tax Collector filters as SQL ($1 = from, $2 = to). Null when a collector filter is asked of a dataset without that dimension. */
function filterClause(cfg: DatasetConfig, f: ReportFilters): { params: unknown[]; filterSql: string } | null {
  const params: unknown[] = [f.from, f.to];
  let filterSql = `
       AND ${cfg.ts} >= (($1::date)::timestamp AT TIME ZONE 'Asia/Kolkata')
       AND ${cfg.ts} <  ((($2::date) + 1)::timestamp AT TIME ZONE 'Asia/Kolkata')`;
  if (f.ward) {
    params.push(f.ward);
    filterSql += ` AND ${cfg.ward} = $${params.length}`;
  }
  if (f.wardScope) {
    params.push(f.wardScope);
    filterSql += ` AND ${cfg.ward} = ANY($${params.length}::text[])`;
  }
  if (f.selfCollector && cfg.collUser) {
    params.push(f.selfCollector);
    filterSql += ` AND ${cfg.collUser} = $${params.length}`;
  }
  if (f.collector) {
    // A collector filter makes no sense for a dataset without that dimension.
    if (!cfg.collUser) return null;
    params.push(f.collector);
    filterSql += ` AND ${cfg.collUser} = $${params.length}`;
  }
  return { params, filterSql };
}

async function runDataset(cfg: DatasetConfig, f: ReportFilters, allWards: string[], allCollectors: { username: string; name: string }[]): Promise<DatasetReport> {
  const built = filterClause(cfg, f);
  if (!built) return { total: { count: 0, amount: 0, count2: 0 }, series: [], byWard: [], byCollector: [] };
  const { params, filterSql } = built;

  const sql = `
    SELECT ${bucketSql(f.period, cfg.ts)} AS bucket,
           ${cfg.ward} AS ward,
           ${cfg.collUser ?? "NULL::text"} AS coll_user,
           ${cfg.collUser ? cfg.collName : "NULL::text"} AS coll_name,
           ${cfg.typeExpr ?? "NULL::text"} AS type,
           COUNT(*)::int AS n,
           ${cfg.amount ? `COALESCE(SUM(${cfg.amount}), 0)::float8` : "0::float8"} AS amt,
           ${cfg.count2 ? `(COUNT(*) FILTER (WHERE ${cfg.count2}))::int` : "0"} AS n2,
           ${cfg.userChargeAmount ? `COALESCE(SUM(${cfg.userChargeAmount}), 0)::float8` : "0::float8"} AS uc,
           ${cfg.otherChargesAmount ? `COALESCE(SUM(${cfg.otherChargesAmount}), 0)::float8` : "0::float8"} AS oc
      FROM ${cfg.from}
     WHERE ${cfg.where}
       ${filterSql}
     GROUP BY 1, 2, 3, 4, 5`;

  const { rows } = await pool.query<{
    bucket: string;
    ward: string | null;
    coll_user: string | null;
    coll_name: string | null;
    type: string | null;
    n: number;
    amt: number;
    n2: number;
    uc: number;
    oc: number;
  }>(sql, params);
  const split = !!cfg.userChargeAmount;
  const blank = (): Tally => (split ? { count: 0, amount: 0, count2: 0, userCharge: 0, otherCharges: 0 } : { count: 0, amount: 0, count2: 0 });

  const total: Tally = blank();
  const series = new Map<string, SeriesPoint>();
  const wards = new Map<string, WardRow>();
  const collectors = new Map<string, CollectorRow>();
  const types = new Map<string, { count: number; amount: number; userCharge?: number; otherCharges?: number }>();
  const breakdown = new Map<string, BreakdownRow>();
  const periodWard = new Map<string, PeriodWardRow>();
  const collectorWards = new Map<string, Set<string>>();

  const add = (t: Tally, r: { n: number; amt: number; n2: number; uc: number; oc: number }) => {
    t.count += r.n;
    t.amount += r.amt;
    t.count2 += r.n2;
    if (split) {
      t.userCharge = (t.userCharge ?? 0) + r.uc;
      t.otherCharges = (t.otherCharges ?? 0) + r.oc;
    }
  };

  for (const r of rows) {
    add(total, r);
    if (!series.has(r.bucket)) series.set(r.bucket, { bucket: r.bucket, ...blank() });
    add(series.get(r.bucket)!, r);

    const wardKey = r.ward?.trim() ? r.ward.trim() : "(no ward)";
    if (!wards.has(wardKey)) wards.set(wardKey, { ward: wardKey, ...blank() });
    add(wards.get(wardKey)!, r);
    const pwKey = `${r.bucket}\u0000${wardKey}`;
    if (!periodWard.has(pwKey)) periodWard.set(pwKey, { bucket: r.bucket, ward: wardKey, ...blank() });
    add(periodWard.get(pwKey)!, r);

    if (cfg.collUser) {
      const key = r.coll_user ?? "";
      if (!collectors.has(key))
        collectors.set(key, { username: r.coll_user, name: r.coll_user ? (r.coll_name ?? r.coll_user) : "Not attributed to a collector", ...blank() });
      add(collectors.get(key)!, r);
      if (!collectorWards.has(key)) collectorWards.set(key, new Set());
      collectorWards.get(key)!.add(wardKey);
    }
    if (cfg.typeExpr && cfg.collUser) {
      const mode = r.type ?? "Unknown";
      const k = `${wardKey}\u0000${r.coll_user ?? ""}\u0000${mode}`;
      const b = breakdown.get(k) ?? {
        ward: wardKey,
        collectorUsername: r.coll_user,
        collectorName: r.coll_user ? (r.coll_name ?? r.coll_user) : "Not attributed to a collector",
        mode,
        count: 0,
        amount: 0,
        userCharge: 0,
        otherCharges: 0,
      };
      b.count += r.n;
      b.amount += r.amt;
      b.userCharge += r.uc;
      b.otherCharges += r.oc;
      breakdown.set(k, b);
    }
    if (cfg.typeExpr && r.type) {
      const t = types.get(r.type) ?? (split ? { count: 0, amount: 0, userCharge: 0, otherCharges: 0 } : { count: 0, amount: 0 });
      t.count += r.n;
      t.amount += r.amt;
      if (split) {
        t.userCharge = (t.userCharge ?? 0) + r.uc;
        t.otherCharges = (t.otherCharges ?? 0) + r.oc;
      }
      types.set(r.type, t);
    }
  }

  if (cfg.fillWards && !f.ward) {
    for (const w of allWards) if (!wards.has(w)) wards.set(w, { ward: w, ...blank() });
  }
  if (cfg.fillCollectors && cfg.collUser && !f.collector) {
    for (const c of allCollectors) if (!collectors.has(c.username)) collectors.set(c.username, { username: c.username, name: c.name, ...blank() });
  }

  return {
    total,
    series: [...series.values()].sort((a, b) => a.bucket.localeCompare(b.bucket)),
    byWard: [...wards.values()].sort((a, b) => compareWards(a.ward, b.ward)),
    byCollector: [...collectors.values()]
      .map((c) => ({ ...c, wards: [...(collectorWards.get(c.username ?? "") ?? [])].sort(compareWards) }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    seriesByWard: [...periodWard.values()].sort((a, b) => a.bucket.localeCompare(b.bucket) || compareWards(a.ward, b.ward)),
    ...(cfg.typeExpr ? { byType: [...types.entries()].map(([type, t]) => ({ type, ...t })).sort((a, b) => b.amount - a.amount || b.count - a.count) } : {}),
    ...(cfg.typeExpr && cfg.collUser
      ? {
          breakdown: [...breakdown.values()].sort(
            (a, b) => compareWards(a.ward, b.ward) || a.collectorName.localeCompare(b.collectorName) || a.mode.localeCompare(b.mode),
          ),
        }
      : {}),
  };
}

export async function listReportFilterOptions(wardScope?: string[], selfCollector?: string): Promise<{ wards: string[]; collectors: { username: string; name: string; code: string | null }[] }> {
  const [w, c] = await Promise.all([
    pool.query<{ ward: string }>(`SELECT DISTINCT btrim(ward) AS ward FROM properties WHERE ward IS NOT NULL AND btrim(ward) <> ''`),
    pool.query<{ username: string; display_name: string; tax_collector_code: string | null }>(
      `SELECT username, display_name, tax_collector_code FROM admins WHERE role = 'tax_collector' AND active = TRUE ORDER BY display_name`,
    ),
  ]);
  let wards = w.rows.map((r) => r.ward);
  let collectors = c.rows.map((r) => ({ username: r.username, name: r.display_name, code: r.tax_collector_code }));
  if (wardScope) {
    // Only the viewer's own wards, and only the collectors who work in them.
    wards = wards.filter((x) => wardScope.includes(x));
    const { rows } = await pool.query<{ tax_collector_username: string }>(
      `SELECT DISTINCT tax_collector_username FROM tax_collector_login_wards WHERE ward = ANY($1::text[])`,
      [wardScope],
    );
    const inScope = new Set(rows.map((r) => r.tax_collector_username));
    collectors = collectors.filter((x) => inScope.has(x.username));
  }
  if (selfCollector) collectors = collectors.filter((x) => x.username === selfCollector);
  return { wards: wards.sort(compareWards), collectors };
}

/** Who actually received a payment (counter operator, agency operator, tax collector, online) - as opposed to the
 * tax collector it is credited to, which is what the collection dataset's byCollector shows. */
export interface ReceivedByRow {
  role: "operator" | "agency_operator" | "tax_collector" | "online" | "other";
  roleLabel: string;
  username: string | null;
  name: string;
  count: number;
  amount: number;
}

const RECEIVED_BY_ROLE_LABEL: Record<ReceivedByRow["role"], string> = {
  operator: "Counter Operator",
  agency_operator: "Agency Operator",
  tax_collector: "Tax Collector (field)",
  online: "Online (citizen)",
  other: "Other / older record",
};

async function runReceivedBy(f: ReportFilters): Promise<ReceivedByRow[]> {
  const ward = "btrim(p.ward)";
  const collUser = "COALESCE(a.username, CASE WHEN t.collected_by_role = 'tax_collector' THEN t.collected_by_username END, t.tax_collector_code)";
  const params: unknown[] = [f.from, f.to];
  let filterSql = "";
  if (f.ward) {
    params.push(f.ward);
    filterSql += ` AND ${ward} = $${params.length}`;
  }
  if (f.wardScope) {
    params.push(f.wardScope);
    filterSql += ` AND ${ward} = ANY($${params.length}::text[])`;
  }
  for (const c of [f.selfCollector, f.collector]) {
    if (!c) continue;
    params.push(c);
    filterSql += ` AND ${collUser} = $${params.length}`;
  }
  const { rows } = await pool.query<{ role: ReceivedByRow["role"]; username: string | null; name: string; n: number; amt: number }>(
    `SELECT CASE WHEN t.payment_mode = 'Online' OR t.collected_by = 'Citizen Self-Service' THEN 'online'
                 WHEN t.collected_by_role IN ('operator', 'agency_operator', 'tax_collector') THEN t.collected_by_role
                 ELSE 'other' END AS role,
            CASE WHEN t.payment_mode = 'Online' OR t.collected_by = 'Citizen Self-Service' THEN NULL ELSE t.collected_by_username END AS username,
            CASE WHEN t.payment_mode = 'Online' OR t.collected_by = 'Citizen Self-Service' THEN 'Online payment gateway'
                 ELSE COALESCE(o.display_name, ad.display_name, t.collected_by, '(not recorded)') END AS name,
            COUNT(*)::int AS n, COALESCE(SUM(t.amount_received), 0)::float8 AS amt
       FROM transactions t
       JOIN properties p ON p.holding_no = t.holding_no
       LEFT JOIN admins a ON a.tax_collector_code = t.tax_collector_code AND a.role = 'tax_collector'
       LEFT JOIN operators o ON t.collected_by_role = 'operator' AND o.username = t.collected_by_username
       LEFT JOIN admins ad ON t.collected_by_role IN ('agency_operator', 'tax_collector') AND ad.username = t.collected_by_username
      WHERE t.status = 'success' AND t.cancelled = FALSE AND t.receipt_no IS NOT NULL
        AND t.txn_date >= (($1::date)::timestamp AT TIME ZONE 'Asia/Kolkata')
        AND t.txn_date <  ((($2::date) + 1)::timestamp AT TIME ZONE 'Asia/Kolkata')
        ${filterSql}
      GROUP BY 1, 2, 3`,
    params,
  );
  const order: ReceivedByRow["role"][] = ["agency_operator", "operator", "tax_collector", "online", "other"];
  return rows
    .map((r) => ({ role: r.role, roleLabel: RECEIVED_BY_ROLE_LABEL[r.role], username: r.username, name: r.name, count: r.n, amount: Math.round(r.amt * 100) / 100 }))
    .sort((a, b) => order.indexOf(a.role) - order.indexOf(b.role) || b.amount - a.amount || a.name.localeCompare(b.name));
}

export interface AgencyReport {
  filters: ReportFilters;
  collection: DatasetReport;
  /** The same collection by who received the money (each counter / agency operator, field collector, online). */
  receivedBy: ReceivedByRow[];
  noticesGenerated: DatasetReport;
  receivingCopies: DatasetReport;
  resurveyFlags: DatasetReport;
  newHouses: DatasetReport;
  collectionIssues: DatasetReport;
  ranking: {
    highestWards: WardRow[];
    lowestWards: WardRow[];
    highestCollectors: CollectorRow[];
    lowestCollectors: CollectorRow[];
  };
}

/**
 * A receipt's amount split into holding tax, the solid waste user charge and other charges (Jan 2027). The user charge
 * is what the receipt moved "user charge paid till" by (solid_waste_payment_log); for an older receipt without that
 * entry, the user charge printed on it. Other charges are the rest of its other charges (water, boring, penal charge,
 * form fee, misc). Holding tax is what is left: tax with late fee / penalty, net of rebate and round-off.
 */
const RECEIPT_USER_CHARGE_JOIN = `LEFT JOIN LATERAL (SELECT sum(l.amount) AS amount FROM solid_waste_payment_log l WHERE l.receipt_no = t.receipt_no) swl ON TRUE`;
const RECEIPT_USER_CHARGE = `LEAST(COALESCE(t.other_charges, 0), COALESCE(swl.amount,
    CASE WHEN (t.receipt_snapshot #>> '{property,solid_waste_charge}') ~ '^[0-9]+(\\.[0-9]+)?$'
         THEN (t.receipt_snapshot #>> '{property,solid_waste_charge}')::numeric END, 0))`;
const RECEIPT_OTHER_CHARGES = `GREATEST(COALESCE(t.other_charges, 0) - ${RECEIPT_USER_CHARGE}, 0)`;

/** The report's datasets: where each one's rows come from and how they map to time, ward, Tax Collector and amount. */
function datasetConfigs(): Record<string, DatasetConfig> {
  return {
  collection: {
    from: `transactions t
           JOIN properties p ON p.holding_no = t.holding_no
           LEFT JOIN admins a ON a.tax_collector_code = t.tax_collector_code AND a.role = 'tax_collector'
           ${RECEIPT_USER_CHARGE_JOIN}`,
    where: `t.status = 'success' AND t.cancelled = FALSE AND t.receipt_no IS NOT NULL`,
    ts: "t.txn_date",
    ward: "btrim(p.ward)",
    collUser: "COALESCE(a.username, CASE WHEN t.collected_by_role = 'tax_collector' THEN t.collected_by_username END, t.tax_collector_code)",
    collName: "COALESCE(a.display_name, t.tax_collector_name, t.collected_by, t.tax_collector_code)",
    amount: "t.amount_received",
    userChargeAmount: RECEIPT_USER_CHARGE,
    otherChargesAmount: RECEIPT_OTHER_CHARGES,
    // Payment-mode-wise split of the collection.
    // Spellings of the same mode from the old data are counted together (CHEQUE / Cheque, DD / Demand Draft ...).
    typeExpr: `CASE lower(btrim(COALESCE(t.payment_mode, '')))
                 WHEN '' THEN 'Unknown'
                 WHEN 'cash' THEN 'Cash'
                 WHEN 'cheque' THEN 'Cheque'
                 WHEN 'dd' THEN 'Demand Draft'
                 WHEN 'demand draft' THEN 'Demand Draft'
                 WHEN 'upi' THEN 'UPI'
                 WHEN 'online / upi' THEN 'UPI'
                 WHEN 'card' THEN 'Card'
                 WHEN 'online banking' THEN 'Online Banking'
                 WHEN 'online' THEN 'Online'
                 ELSE btrim(t.payment_mode) END`,
    fillWards: true,
    fillCollectors: true,
  },
  noticesGenerated: {
    from: `demand_notices d JOIN properties p ON p.holding_no = d.holding_no`,
    where: `d.cancelled = FALSE`,
    ts: "d.notice_date",
    ward: "btrim(p.ward)",
    collUser: null,
    collName: "",
    amount: "d.total_amount_demanded",
    // Delivered = at least one signed receiving copy has been uploaded for the notice.
    count2: `EXISTS (SELECT 1 FROM demand_notice_receiving_copies c WHERE c.demand_no = d.demand_no)`,
    fillWards: true,
    fillCollectors: false,
  },
  receivingCopies: {
    from: `demand_notice_receiving_copies c
           JOIN demand_notices d ON d.demand_no = c.demand_no
           JOIN properties p ON p.holding_no = d.holding_no
           LEFT JOIN admins a ON a.username = c.uploaded_by_username`,
    where: "TRUE",
    ts: "c.uploaded_at",
    ward: "btrim(p.ward)",
    collUser: "COALESCE(a.username, c.uploaded_by_username)",
    collName: "COALESCE(a.display_name, c.uploaded_by_display_name)",
    fillWards: true,
    fillCollectors: true,
  },
  resurveyFlags: {
    from: `property_resurvey_flags f
           JOIN properties p ON p.holding_no = f.holding_no
           LEFT JOIN admins a ON a.username = f.flagged_by_username`,
    where: "TRUE",
    ts: "f.flagged_at",
    ward: "btrim(p.ward)",
    collUser: "COALESCE(a.username, f.flagged_by_username)",
    collName: "COALESCE(a.display_name, f.flagged_by_display_name)",
    count2: "f.status = 'open'",
    fillWards: false,
    fillCollectors: true,
  },
  newHouses: {
    from: `unsurveyed_houses u LEFT JOIN admins a ON a.username = u.recorded_by_username`,
    where: "TRUE",
    ts: "u.recorded_at",
    ward: "btrim(u.ward)",
    collUser: "COALESCE(a.username, u.recorded_by_username)",
    collName: "COALESCE(a.display_name, u.recorded_by_display_name)",
    fillWards: false,
    fillCollectors: true,
  },
  collectionIssues: {
    from: `collection_issues ci
           JOIN properties p ON p.holding_no = ci.holding_no
           LEFT JOIN admins a ON a.username = ci.reported_by_username`,
    where: "TRUE",
    ts: "ci.reported_at",
    ward: "btrim(p.ward)",
    collUser: "COALESCE(a.username, ci.reported_by_username)",
    collName: "COALESCE(a.display_name, ci.reported_by_display_name)",
    typeExpr: "ci.issue_type",
    fillWards: false,
    fillCollectors: true,
  },
};
}

export async function buildAgencyReport(f: ReportFilters): Promise<AgencyReport> {
  const { wards, collectors } = await listReportFilterOptions(f.wardScope, f.selfCollector);
  const collList = collectors.map((c) => ({ username: c.username, name: c.name }));

  const configs = datasetConfigs();
  const [collection, noticesGenerated, receivingCopies, resurveyFlags, newHouses, collectionIssues] = await Promise.all(
    ["collection", "noticesGenerated", "receivingCopies", "resurveyFlags", "newHouses", "collectionIssues"].map((k) => runDataset(configs[k]!, f, wards, collList)),
  );
  const receivedBy = await runReceivedBy(f);

  const wardsByAmount = [...collection!.byWard].filter((w) => w.ward !== "(no ward)").sort((a, b) => b.amount - a.amount || compareWards(a.ward, b.ward));
  const collsByAmount = [...collection!.byCollector].filter((c) => c.username !== null).sort((a, b) => b.amount - a.amount || a.name.localeCompare(b.name));

  return {
    filters: f,
    collection: collection!,
    receivedBy,
    noticesGenerated: noticesGenerated!,
    receivingCopies: receivingCopies!,
    resurveyFlags: resurveyFlags!,
    newHouses: newHouses!,
    collectionIssues: collectionIssues!,
    ranking: {
      highestWards: wardsByAmount.slice(0, 5),
      lowestWards: [...wardsByAmount].reverse().slice(0, 5),
      highestCollectors: collsByAmount.slice(0, 5),
      lowestCollectors: [...collsByAmount].reverse().slice(0, 5),
    },
  };
}

// ---------------------------------------------------------------------------
// Agency Team Leader: ward-wise demand notices for holdings with dues pending
// ---------------------------------------------------------------------------

/** A holding with something to pay: has floors, not disputed, tax paid only till an earlier year than its assessment year. */
const PENDING_HOLDING_SQL = `
  FROM properties p
  WHERE NOT COALESCE(p.is_disputed, FALSE)
    AND NOT p.resurvey_required
    AND NOT EXISTS (SELECT 1 FROM demand_notices h WHERE h.holding_no = p.holding_no AND h.on_hold)
    AND EXISTS (SELECT 1 FROM floors f WHERE f.holding_no = p.holding_no)
    AND (p.tax_paid_till_year IS NULL OR p.tax_paid_till_year < GREATEST(p.assessment_year, current_fy_label()))`;

/** A full-dues notice for the current Indian calendar month that is still live. */
const CURRENT_MONTH_LIVE_NOTICE_SQL = `
  SELECT d.demand_no FROM demand_notices d
   WHERE d.holding_no = $1 AND d.superseded = FALSE AND d.cancelled = FALSE AND d.settled = FALSE
     AND COALESCE(d.part_payment, FALSE) = FALSE
     AND d.notice_date >= (date_trunc('month', now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata')
   ORDER BY d.notice_date DESC LIMIT 1`;

export async function listWardsWithPendingHoldings(): Promise<{ ward: string; pending: number }[]> {
  const { rows } = await pool.query<{ ward: string | null; pending: number }>(
    `SELECT btrim(p.ward) AS ward, COUNT(*)::int AS pending ${PENDING_HOLDING_SQL} GROUP BY 1`,
  );
  return rows
    .map((r) => ({ ward: r.ward && r.ward !== "" ? r.ward : "(no ward)", pending: r.pending }))
    .sort((a, b) => compareWards(a.ward, b.ward));
}

export async function listPendingHoldingNos(ward: string): Promise<string[]> {
  const wardClause = ward === "(no ward)" ? `(p.ward IS NULL OR btrim(p.ward) = '')` : `btrim(p.ward) = $1`;
  const { rows } = await pool.query<{ holding_no: string }>(
    `SELECT p.holding_no ${PENDING_HOLDING_SQL} AND ${wardClause} ORDER BY p.holding_no`,
    ward === "(no ward)" ? [] : [ward],
  );
  return rows.map((r) => r.holding_no);
}

export interface PreparedNotices {
  notices: Awaited<ReturnType<typeof getDemandNoticeForReprint>>[];
  errors: { holdingNo: string; message: string }[];
}

/**
 * For up to 25 holdings: makes sure each still-pending holding has a live
 * full-dues notice for the current month (re-using this month's notice
 * when one exists, otherwise generating a fresh one so the late fee is
 * current), and returns the notices ready to print.
 */
export async function prepareNoticesForPrint(holdingNos: string[], generatedBy: string): Promise<PreparedNotices> {
  if (holdingNos.length === 0 || holdingNos.length > 25) throw ApiError.badRequest("Send between 1 and 25 holdings at a time.");
  const { rows: stillPending } = await pool.query<{ holding_no: string }>(`SELECT p.holding_no ${PENDING_HOLDING_SQL} AND p.holding_no = ANY($1::text[])`, [holdingNos]);
  const pendingSet = new Set(stillPending.map((r) => r.holding_no));

  const result: PreparedNotices = { notices: [], errors: [] };
  for (const holdingNo of holdingNos) {
    if (!pendingSet.has(holdingNo)) {
      result.errors.push({ holdingNo, message: "No dues pending (or disputed / no floor data) - skipped." });
      continue;
    }
    try {
      const existing = await pool.query<{ demand_no: string }>(CURRENT_MONTH_LIVE_NOTICE_SQL, [holdingNo]);
      const demandNo = existing.rows[0]?.demand_no ?? (await generateDemandNotice(holdingNo, generatedBy)).demandNo;
      result.notices.push(await getDemandNoticeForReprint(demandNo));
    } catch (err) {
      result.errors.push({ holdingNo, message: err instanceof Error ? err.message : String(err) });
    }
  }
  return result;
}

/** The newest notice for a holding that can still be paid (not settled, cancelled or superseded) - any month. */
const LATEST_LIVE_NOTICE_SQL = `
  SELECT d.demand_no FROM demand_notices d
   WHERE d.holding_no = $1 AND d.superseded = FALSE AND d.cancelled = FALSE AND d.settled = FALSE
   ORDER BY d.notice_date DESC, d.demand_no DESC LIMIT 1`;

/**
 * Agency Operator: the same ward-wise printing as the Team Leader, but it never creates a demand notice - each holding's
 * current notice (this month's full-dues notice, else its newest notice still open for payment) is reprinted as it is.
 * A holding without one is reported back ("no demand notice generated yet") instead.
 */
export async function printExistingNotices(holdingNos: string[]): Promise<PreparedNotices> {
  if (holdingNos.length === 0 || holdingNos.length > 25) throw ApiError.badRequest("Send between 1 and 25 holdings at a time.");
  const { rows: stillPending } = await pool.query<{ holding_no: string }>(`SELECT p.holding_no ${PENDING_HOLDING_SQL} AND p.holding_no = ANY($1::text[])`, [holdingNos]);
  const pendingSet = new Set(stillPending.map((r) => r.holding_no));
  const result: PreparedNotices = { notices: [], errors: [] };
  for (const holdingNo of holdingNos) {
    if (!pendingSet.has(holdingNo)) {
      result.errors.push({ holdingNo, message: "No dues pending (or disputed / no floor data) - skipped." });
      continue;
    }
    try {
      const current = await pool.query<{ demand_no: string }>(CURRENT_MONTH_LIVE_NOTICE_SQL, [holdingNo]);
      const demandNo = current.rows[0]?.demand_no ?? (await pool.query<{ demand_no: string }>(LATEST_LIVE_NOTICE_SQL, [holdingNo])).rows[0]?.demand_no;
      if (!demandNo) {
        result.errors.push({ holdingNo, message: "No demand notice has been generated for this holding yet (the Nagar Nigam generates it)." });
        continue;
      }
      result.notices.push(await getDemandNoticeForReprint(demandNo));
    } catch (err) {
      result.errors.push({ holdingNo, message: err instanceof Error ? err.message : String(err) });
    }
  }
  return result;
}

// ---------------------------------------------------------------------------
// Dues report (Excel) - holdings with tax pending, for planning door-to-door collection
// ---------------------------------------------------------------------------

export interface DuesReportRow {
  holdingNo: string;
  oldHoldingNo: string | null;
  ward: string | null;
  ownerName: string;
  mobileRaw: string | null;
  /** First valid 10-digit Indian mobile found in the stored field (which may hold two numbers or a +91 / 0 prefix). */
  mobile: string | null;
  taxPaidTill: string | null;
  amountPending: number | null;
  demandNo: string | null;
  noticeDate: string | null;
  remarks: string;
}

export function firstMobile(raw: string | null): string | null {
  if (!raw) return null;
  for (const part of raw.split(/[,/;|]|\s{2,}/)) {
    let d = part.replace(/\D/g, "");
    if (d.length === 12 && d.startsWith("91")) d = d.slice(2);
    else if (d.length === 11 && d.startsWith("0")) d = d.slice(1);
    if (/^[6-9]\d{9}$/.test(d)) return d;
  }
  const all = raw.replace(/\D/g, "").match(/[6-9]\d{9}/);
  return all ? all[0] : null;
}

/**
 * Every holding with tax pending (paid only till before its assessment year, or holding an unpaid demand notice), with
 * the amount of its current demand notice. The monthly demand refresh regenerates that notice on the 1st, so the amount
 * includes the late fee up to this month. Holdings the agency cannot collect from are kept but marked in Remarks.
 */
export async function buildDuesReport(filter: { ward?: string; minAmount?: number; withMobileOnly?: boolean }): Promise<DuesReportRow[]> {
  const params: unknown[] = [];
  let wardClause = "";
  if (filter.ward) {
    if (filter.ward === "(no ward)") wardClause = `AND (p.ward IS NULL OR btrim(p.ward) = '')`;
    else {
      params.push(filter.ward);
      wardClause = `AND btrim(p.ward) = $${params.length}`;
    }
  }
  const { rows } = await pool.query<{
    holding_no: string;
    old_holding_no: string | null;
    ward: string | null;
    owner_name: string;
    mobile_no: string | null;
    tax_paid_till_year: string | null;
    is_disputed: boolean | null;
    resurvey_required: boolean | null;
    on_hold: boolean;
    has_floors: boolean;
    demand_no: string | null;
    notice_date: Date | null;
    total_amount_demanded: string | null;
    part_payment: boolean | null;
  }>(
    `SELECT p.holding_no, p.old_holding_no, btrim(p.ward) AS ward, p.owner_name, p.mobile_no, p.tax_paid_till_year,
            p.is_disputed, p.resurvey_required,
            EXISTS (SELECT 1 FROM demand_notices h WHERE h.holding_no = p.holding_no AND h.on_hold) AS on_hold,
            EXISTS (SELECT 1 FROM floors f WHERE f.holding_no = p.holding_no) AS has_floors,
            n.demand_no, n.notice_date, n.total_amount_demanded, n.part_payment
       FROM properties p
       LEFT JOIN LATERAL (
         SELECT d.demand_no, d.notice_date, d.total_amount_demanded, d.part_payment FROM demand_notices d
          WHERE d.holding_no = p.holding_no AND d.superseded = FALSE AND d.cancelled = FALSE AND d.settled = FALSE
          ORDER BY COALESCE(d.part_payment, FALSE), d.notice_date DESC, d.demand_no DESC LIMIT 1
       ) n ON TRUE
      WHERE ((p.tax_paid_till_year IS NULL OR p.tax_paid_till_year < GREATEST(p.assessment_year, current_fy_label())) OR n.demand_no IS NOT NULL)
        ${wardClause}`,
    params,
  );

  const istMonth = (d: Date) => new Date(d.getTime() + 330 * 60000).toISOString().slice(0, 7);
  const thisMonth = istMonth(new Date());
  let out: DuesReportRow[] = rows.map((r) => {
    const remarks: string[] = [];
    if (r.is_disputed) remarks.push("Disputed - collection blocked");
    if (r.resurvey_required) remarks.push("Re-survey pending - collection blocked");
    if (r.on_hold) remarks.push("Cheque/DD awaiting reconciliation");
    if (!r.has_floors) remarks.push("No floor details on record");
    if (!r.demand_no) remarks.push("No demand notice generated yet - amount not available");
    else if (r.part_payment) remarks.push("Part-payment notice");
    else if (r.notice_date && istMonth(r.notice_date) !== thisMonth) remarks.push("Notice is from an earlier month - amount excludes this month's late fee");
    return {
      holdingNo: r.holding_no,
      oldHoldingNo: r.old_holding_no,
      ward: r.ward && r.ward !== "" ? r.ward : null,
      ownerName: r.owner_name,
      mobileRaw: r.mobile_no,
      mobile: firstMobile(r.mobile_no),
      taxPaidTill: r.tax_paid_till_year,
      amountPending: r.total_amount_demanded == null ? null : Number(r.total_amount_demanded),
      demandNo: r.demand_no,
      noticeDate: r.notice_date ? new Date(r.notice_date.getTime() + 330 * 60000).toISOString().slice(0, 10) : null,
      remarks: remarks.join("; "),
    };
  });
  if (filter.withMobileOnly) out = out.filter((r) => r.mobile);
  if (filter.minAmount != null && filter.minAmount > 0) out = out.filter((r) => (r.amountPending ?? 0) >= filter.minAmount!);
  // Ward, then largest amount first - the order a field team works in.
  return out.sort((a, b) => compareWards(a.ward ?? "~", b.ward ?? "~") || (b.amountPending ?? -1) - (a.amountPending ?? -1) || a.holdingNo.localeCompare(b.holdingNo));
}

/** Wards for the dues report, with how many holdings each would list (same rule as buildDuesReport). */
export async function listDuesReportWards(): Promise<{ ward: string; pending: number }[]> {
  const { rows } = await pool.query<{ ward: string | null; pending: number }>(
    `SELECT btrim(p.ward) AS ward, COUNT(*)::int AS pending FROM properties p
      WHERE (p.tax_paid_till_year IS NULL OR p.tax_paid_till_year < GREATEST(p.assessment_year, current_fy_label()))
         OR EXISTS (SELECT 1 FROM demand_notices d WHERE d.holding_no = p.holding_no AND NOT d.superseded AND NOT d.cancelled AND NOT d.settled)
      GROUP BY 1`,
  );
  return rows
    .map((r) => ({ ward: r.ward && r.ward !== "" ? r.ward : "(no ward)", pending: r.pending }))
    .sort((a, b) => compareWards(a.ward, b.ward));
}

// ---------------------------------------------------------------------------
// Item-wise detail (Dec 2026): one row per receipt, notice, copy, flag, house and issue
// ---------------------------------------------------------------------------

/** Most rows a detail sheet carries; a longer range should be downloaded in parts. */
export const DETAIL_ROW_LIMIT = 100000;
/** Most rows a detail table on the page carries; the Excel has the rest. */
export const DETAIL_VIEW_LIMIT = 5000;

const istDate = (ts: string) => `to_char(${ts} AT TIME ZONE 'Asia/Kolkata', 'DD-MM-YYYY')`;
const istTime = (ts: string) => `to_char(${ts} AT TIME ZONE 'Asia/Kolkata', 'HH12:MI AM')`;

export interface AgencyDetails {
  collection: Record<string, unknown>[];
  noticesGenerated: Record<string, unknown>[];
  receivingCopies: Record<string, unknown>[];
  resurveyFlags: Record<string, unknown>[];
  newHouses: Record<string, unknown>[];
  collectionIssues: Record<string, unknown>[];
  /** Sheets cut off at DETAIL_ROW_LIMIT. */
  truncated: string[];
}

/** Columns (quoted aliases become the Excel headers) and order for each dataset's detail sheet. */
function detailSelects(cfgs: Record<string, DatasetConfig>): Record<string, { joins?: string; select: string; order: string }> {
  const c = cfgs;
  return {
    collection: {
      // The notice the receipt paid: the one recorded on it, else the notice marked settled by this receipt.
      joins: `LEFT JOIN LATERAL (
                SELECT n.demand_no, n.notice_date, n.total_amount_demanded FROM demand_notices n
                 WHERE n.demand_no = t.demand_no
                    OR (t.demand_no IS NULL AND n.settled_receipt_no = t.receipt_no AND n.holding_no = t.holding_no)
                 ORDER BY (n.demand_no = t.demand_no) DESC NULLS LAST, n.notice_date DESC
                 LIMIT 1) dn ON TRUE`,
      select: `t.receipt_no AS "Receipt No",
               ${istDate("t.txn_date")} AS "Date",
               ${istTime("t.txn_date")} AS "Time",
               btrim(p.ward) AS "Ward",
               t.holding_no AS "Holding No",
               p.owner_name AS "Owner",
               ${c.collection!.typeExpr} AS "Payment mode",
               t.amount_received::float8 AS "Amount (Rs)",
               (t.amount_received - ${RECEIPT_USER_CHARGE} - ${RECEIPT_OTHER_CHARGES})::float8 AS "Holding tax (Rs)",
               (${RECEIPT_USER_CHARGE})::float8 AS "Solid waste user charge (Rs)",
               (${RECEIPT_OTHER_CHARGES})::float8 AS "Other charges (Rs)",
               CASE WHEN ${c.collection!.collUser} IS NULL THEN 'Not attributed to a collector' ELSE ${c.collection!.collName} END AS "Tax Collector",
               CASE WHEN t.payment_mode = 'Online' OR t.collected_by = 'Citizen Self-Service' THEN 'Online payment gateway'
                    ELSE t.collected_by END AS "Received by",
               CASE WHEN t.payment_mode = 'Online' OR t.collected_by = 'Citizen Self-Service' THEN 'Online (citizen)'
                    WHEN t.collected_by_role = 'tax_collector' THEN 'Tax Collector (field)'
                    WHEN t.collected_by_role = 'operator' THEN 'Counter Operator'
                    WHEN t.collected_by_role = 'agency_operator' THEN 'Agency Operator'
                    ELSE 'Other / older record' END AS "Received at",
               CASE WHEN dn.demand_no IS NOT NULL THEN 'Yes' ELSE 'No' END AS "Paid against demand notice",
               dn.demand_no AS "Demand notice No",
               ${istDate("dn.notice_date")} AS "Notice date",
               dn.total_amount_demanded::float8 AS "Notice amount (Rs)",
               t.arrear_periods_paid AS "Periods paid",
               t.instrument_no AS "Cheque / DD / UTR No",
               to_char(t.instrument_date, 'DD-MM-YYYY') AS "Instrument date",
               t.bank_name AS "Bank",
               t.order_id AS "Online order ID",
               t.counter AS "Counter",
               initcap(replace(t.reconcile_status, '_', ' ')) AS "Reconciliation"`,
      order: "t.txn_date, t.receipt_no",
    },
    noticesGenerated: {
      select: `d.demand_no AS "Demand notice No",
               ${istDate("d.notice_date")} AS "Date",
               ${istTime("d.notice_date")} AS "Time",
               btrim(p.ward) AS "Ward",
               d.holding_no AS "Holding No",
               p.owner_name AS "Owner",
               d.total_amount_demanded::float8 AS "Amount demanded (Rs)",
               concat_ws(' to ', d.demand_from_year, d.demand_upto_year) AS "Years",
               d.reminder_number AS "Reminder No",
               d.generated_by AS "Generated by",
               CASE WHEN EXISTS (SELECT 1 FROM demand_notice_receiving_copies rc WHERE rc.demand_no = d.demand_no) THEN 'Yes' ELSE 'No' END AS "Delivered (copy uploaded)",
               CASE WHEN d.settled THEN 'Yes' ELSE 'No' END AS "Paid",
               d.settled_receipt_no AS "Paid by receipt No",
               ${istDate("d.settled_at")} AS "Paid on"`,
      order: "d.notice_date, d.demand_no",
    },
    receivingCopies: {
      select: `c.demand_no AS "Demand notice No",
               c.copy_no AS "Copy No",
               ${istDate("c.uploaded_at")} AS "Date",
               ${istTime("c.uploaded_at")} AS "Time",
               btrim(p.ward) AS "Ward",
               d.holding_no AS "Holding No",
               p.owner_name AS "Owner",
               ${c.receivingCopies!.collName} AS "Uploaded by",
               d.total_amount_demanded::float8 AS "Notice amount (Rs)",
               c.water_connection_status AS "Water connection",
               c.latitude::float8 AS "Latitude",
               c.longitude::float8 AS "Longitude"`,
      order: "c.uploaded_at, c.id",
    },
    resurveyFlags: {
      select: `${istDate("f.flagged_at")} AS "Date",
               ${istTime("f.flagged_at")} AS "Time",
               btrim(p.ward) AS "Ward",
               f.holding_no AS "Holding No",
               p.owner_name AS "Owner",
               ${c.resurveyFlags!.collName} AS "Flagged by",
               f.remarks AS "Remarks",
               initcap(replace(f.status, '_', ' ')) AS "Status",
               f.reviewed_by_display_name AS "Reviewed by",
               ${istDate("f.reviewed_at")} AS "Reviewed on",
               f.review_notes AS "Review notes"`,
      order: "f.flagged_at, f.id",
    },
    newHouses: {
      select: `${istDate("u.recorded_at")} AS "Date",
               ${istTime("u.recorded_at")} AS "Time",
               btrim(u.ward) AS "Ward",
               u.locality AS "Locality",
               u.house_no AS "House No",
               u.address AS "Address",
               u.landmark AS "Landmark",
               u.owner_name AS "Owner",
               ${c.newHouses!.collName} AS "Recorded by",
               initcap(replace(u.status, '_', ' ')) AS "Status",
               u.notes AS "Notes",
               u.latitude::float8 AS "Latitude",
               u.longitude::float8 AS "Longitude"`,
      order: "u.recorded_at, u.id",
    },
    collectionIssues: {
      select: `${istDate("ci.reported_at")} AS "Date",
               ${istTime("ci.reported_at")} AS "Time",
               btrim(p.ward) AS "Ward",
               ci.holding_no AS "Holding No",
               p.owner_name AS "Owner",
               initcap(replace(ci.issue_type, '_', ' ')) AS "Issue",
               ci.notes AS "Notes",
               ${c.collectionIssues!.collName} AS "Reported by",
               initcap(replace(ci.status, '_', ' ')) AS "Status",
               initcap(replace(ci.resolved_how, '_', ' ')) AS "Resolved how",
               ${istDate("ci.resolved_at")} AS "Resolved on",
               ci.resolution_note AS "Resolution note"`,
      order: "ci.reported_at, ci.id",
    },
  };
}

/** Every receipt, notice, receiving copy, resurvey flag, new house and collection issue in the range, with the same ward / Tax Collector filters as the report. */
export async function buildAgencyDetails(f: ReportFilters, limit: number = DETAIL_ROW_LIMIT): Promise<AgencyDetails> {
  const cfgs = datasetConfigs();
  const selects = detailSelects(cfgs);
  const truncated: string[] = [];
  const keys = ["collection", "noticesGenerated", "receivingCopies", "resurveyFlags", "newHouses", "collectionIssues"] as const;
  const results = await Promise.all(
    keys.map(async (k) => {
      const cfg = cfgs[k]!;
      const sel = selects[k]!;
      const built = filterClause(cfg, f);
      if (!built) return [];
      const { rows } = await pool.query<Record<string, unknown>>(
        `SELECT ${sel.select}
           FROM ${cfg.from} ${sel.joins ?? ""}
          WHERE ${cfg.where} ${built.filterSql}
          ORDER BY ${sel.order}
          LIMIT ${Math.floor(limit) + 1}`,
        built.params,
      );
      if (rows.length > limit) {
        truncated.push(k);
        rows.length = limit;
      }
      return rows;
    }),
  );
  const [collection, noticesGenerated, receivingCopies, resurveyFlags, newHouses, collectionIssues] = results;
  return { collection: collection!, noticesGenerated: noticesGenerated!, receivingCopies: receivingCopies!, resurveyFlags: resurveyFlags!, newHouses: newHouses!, collectionIssues: collectionIssues!, truncated };
}
