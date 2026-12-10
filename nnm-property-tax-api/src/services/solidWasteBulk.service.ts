import { randomUUID } from "node:crypto";
import { pool } from "../config/db";
import { LEGACY_SOLID_WASTE_TYPE, SOLID_WASTE_RATE, solidWasteTypeForArea } from "../constants/taxRates";
import { ApiError } from "../utils/ApiError";
import { annualSolidWasteCharge, calculateSolidWasteCharge } from "./charges.service";
import { launchRefresh, refreshRunning } from "./demandRefresh.service";
import type { PropertyRow } from "../types/property.types";

/**
 * Bulk change of solid waste user types (Dec 2026). The user charge rates changed, and holdings still on an old or
 * unrecognised user type (spelling variants from the old data, blank) were being corrected one request at a time.
 * Here the Municipal Commissioner sees every user type in use with its number of holdings, maps each to a new category
 * and applies it to all those holdings at once. Shops and marriage halls get their size slab from each holding's
 * built-up area in use, as for a single approval.
 *
 * Open demand notices printed with the old user charge can't be collected against (solidWasteGuard), so after a
 * mapping - or on its own - they are re-issued at the current rates by the demand refresh job ('user_charge' run, not
 * counted as a reminder).
 */

export const BLANK_TYPE = "";

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "");

/** Current and earlier category names, matched ignoring case, spaces and punctuation -> the new category. */
const SUGGEST = new Map<string, string>([
  ...Object.keys(SOLID_WASTE_RATE).map((k) => [norm(k), k] as [string, string]),
  ...Object.entries(LEGACY_SOLID_WASTE_TYPE).map(([k, v]) => [norm(k), v] as [string, string]),
]);

/** Last resort for free-text types: a keyword in the name suggests the category (only a default - the officer decides). */
const KEYWORDS: [RegExp, string][] = [
  [/bpl|slum/, "BPL House/ Slum"],
  [/apartment|rwa|flat/, "Apartment/RWA"],
  [/marriage|banquet|festival|exhibition/, "Small marriage hall (upto 4000 sq ft)"],
  [/godown|warehouse|coldstorage/, "Godown, warehouse"],
  [/clinic|dispensary|lab/, "Private clinic"],
  [/hospital.*above50|above50bed/, "Hospital (above 50 beds)"],
  [/hospital|nursing/, "Private nursing home, Hospital"],
  [/temple|mandir|masjid|mosque|church|gurudwara|religious/, "Religious places"],
  [/vendor|thela/, "Street Vendor"],
  [/shop|dukan|store/, "Shop (upto 1000 sq ft)"],
  [/hotel|restaurant|lodge|dharamshala|bank|mall|office|commercial|coaching/, "Other commercial establishment, Mall, Hotel, Bank"],
  [/residential|residence|house|home|awas|makan/, "Residential House"],
];

export type TypeStatus = "current" | "old" | "unknown";

export interface UserTypeInUse {
  type: string; // as stored (trimmed); "" = no type entered
  holdings: number;
  status: TypeStatus;
  suggestion: string | null;
  monthlyRate: number | null;
}

function classify(type: string): { status: TypeStatus; suggestion: string | null } {
  if (type === BLANK_TYPE) return { status: "unknown", suggestion: null };
  if (SOLID_WASTE_RATE[type] !== undefined) return { status: "current", suggestion: type };
  if (LEGACY_SOLID_WASTE_TYPE[type]) return { status: "old", suggestion: LEGACY_SOLID_WASTE_TYPE[type]! };
  const n = norm(type);
  return { status: "unknown", suggestion: SUGGEST.get(n) ?? KEYWORDS.find(([re]) => re.test(n))?.[1] ?? null };
}

/** Open full notices whose printed user charge no longer matches what the holding owes now (the collection guard refuses them). */
export async function findHoldingsWithStaleUserCharge(): Promise<string[]> {
  const { rows } = await pool.query<PropertyRow & { printed: string | null }>(
    `SELECT DISTINCT ON (p.holding_no) p.*, d.snapshot #>> '{property,solid_waste_charge}' AS printed
       FROM demand_notices d JOIN properties p ON p.holding_no = d.holding_no
      WHERE NOT d.settled AND NOT d.cancelled AND NOT d.superseded AND NOT d.on_hold AND NOT COALESCE(d.part_payment, FALSE)
        AND d.snapshot #>> '{property,solid_waste_charge}' IS NOT NULL
        AND COALESCE(d.snapshot #>> '{totals,solidWasteNotIncluded}', '') IN ('', 'false', '0', 'null')
      ORDER BY p.holding_no, d.notice_date DESC`,
  );
  return rows
    .filter((r) => {
      const printed = Number(r.printed) || 0;
      const owed = calculateSolidWasteCharge(r);
      if (owed <= 0) return false;
      return printed > 0 ? Math.abs(printed - owed) >= 1 : true;
    })
    .map((r) => r.holding_no);
}

export async function userChargeMappingOverview() {
  const { rows } = await pool.query<{ type: string; holdings: number }>(
    `SELECT COALESCE(btrim(solid_waste_charge_type), '') AS type, count(*)::int AS holdings
       FROM properties GROUP BY 1 ORDER BY 2 DESC, 1`,
  );
  const types: UserTypeInUse[] = rows.map((r) => {
    const c = classify(r.type);
    return { type: r.type, holdings: r.holdings, ...c, monthlyRate: c.status === "current" ? SOLID_WASTE_RATE[r.type]! : null };
  });
  const { rows: runs } = await pool.query(
    `SELECT id, started_by, status, started_at, finished_at, total, processed, failed, errors, message
       FROM demand_refresh_runs WHERE trigger = 'user_charge' ORDER BY started_at DESC LIMIT 5`,
  );
  return {
    categories: Object.entries(SOLID_WASTE_RATE).map(([name, monthly]) => ({ name, monthly })),
    types,
    staleNoticeHoldings: (await findHoldingsWithStaleUserCharge()).length,
    refreshRunning: await refreshRunning(),
    runs,
  };
}

export interface MappingInput {
  from: string;
  to: string;
}

/** Applies old type -> new category to every holding of that type, then re-issues the notices printed at the old charge. */
export async function applyUserChargeMapping(mappings: MappingInput[], by: string) {
  const clean = mappings.map((m) => ({ from: m.from.trim(), to: m.to.trim() })).filter((m) => m.to && m.to !== m.from);
  if (clean.length === 0) throw ApiError.badRequest("Choose a new category for at least one user type.");
  for (const m of clean) {
    if (SOLID_WASTE_RATE[m.to] === undefined) throw ApiError.badRequest(`"${m.to}" is not one of the new user charge categories.`);
  }
  if (new Set(clean.map((m) => m.from)).size !== clean.length) throw ApiError.badRequest("Each user type can be mapped only once.");

  const batchId = randomUUID();
  const perType: { from: string; to: string; holdings: number; changed: number }[] = [];
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    for (const m of clean) {
      const { rows } = await client.query<PropertyRow & { sqft: string | null }>(
        `SELECT p.*, (SELECT SUM(f.buildup_sqft) FROM floors f WHERE f.holding_no = p.holding_no AND COALESCE(f.closing_year, '') = '') AS sqft
           FROM properties p WHERE COALESCE(btrim(p.solid_waste_charge_type), '') = $1 FOR UPDATE OF p`,
        [m.from],
      );
      let changed = 0;
      for (const p of rows) {
        const newType = solidWasteTypeForArea(m.to, Number(p.sqft ?? 0));
        if (p.solid_waste_charge_type === newType) continue;
        const oldAnnual = annualSolidWasteCharge(p);
        const newAnnual = annualSolidWasteCharge({ ...p, solid_waste_charge_type: newType });
        await client.query(
          `UPDATE properties SET solid_waste_charge_type = $2, solid_waste_charge = $3,
             solid_waste_months = COALESCE(NULLIF(solid_waste_months, 0), 12),
             last_modified_by = LEFT($4, 64), last_modified_date = now() WHERE holding_no = $1`,
          [p.holding_no, newType, newAnnual, by],
        );
        await client.query(
          `INSERT INTO solid_waste_bulk_changes (batch_id, holding_no, old_type, new_type, old_annual, new_annual, changed_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [batchId, p.holding_no, p.solid_waste_charge_type, newType, oldAnnual, newAnnual, by],
        );
        changed++;
      }
      perType.push({ from: m.from, to: m.to, holdings: rows.length, changed });
    }
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
  const changed = perType.reduce((s, t) => s + t.changed, 0);
  console.log(`[user-charge] bulk mapping ${batchId} by ${by}: ${changed} holding(s) changed`);
  const reissue = await startUserChargeNoticeRefresh(by, false);
  return { batchId, perType, changed, ...reissue };
}

/** Starts re-issuing the notices printed at the old user charge (background job). */
export async function startUserChargeNoticeRefresh(
  by: string,
  strict = true,
): Promise<{ staleNoticeHoldings: number; reissueStarted: boolean }> {
  const stale = (await findHoldingsWithStaleUserCharge()).length;
  if (stale === 0) {
    if (strict) throw ApiError.badRequest("No open demand notice carries an out-of-date user charge.");
    return { staleNoticeHoldings: 0, reissueStarted: false };
  }
  if (await refreshRunning()) {
    if (strict) throw new ApiError(409, "A demand refresh is already running - start this again once it has finished.");
    return { staleNoticeHoldings: stale, reissueStarted: false };
  }
  launchRefresh("user_charge", by);
  return { staleNoticeHoldings: stale, reissueStarted: true };
}
