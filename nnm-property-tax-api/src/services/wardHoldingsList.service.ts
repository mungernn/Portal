import { pool } from "../config/db";
import { ApiError } from "../utils/ApiError";
import { normalizeWard } from "../utils/ward";
import type { AdminTokenPayload } from "../types/admin.types";
import { fieldWardScope } from "./migRecord.service";

/**
 * Ward holdings list (Dec 2026): every registered holding of one ward, for the Tax Surveyor / MIG Surveyor to print or
 * download (Excel) and carry while surveying - to mark where each holding is, cover all holdings of a locality in one
 * visit, and check whether a property is already registered. Ordered by address (locality), then holding number.
 * A surveyor gets only the wards assigned to him; the Tax Daroga and senior officers any ward.
 */

const ROLES = ["tax_surveyor", "mig_surveyor", "tax_daroga", "city_manager", "deputy_commissioner", "commissioner"];
const MAX_ROWS = 10000;

export interface WardHoldingRow {
  holdingNo: string;
  oldHoldingNo: string | null;
  ownerName: string | null;
  relative: string | null;
  address: string | null;
  mobile: string | null;
  builtUpSqft: number | null;
  usage: string | null;
  note: string | null;
}

async function scopeFor(u: AdminTokenPayload): Promise<string[] | null> {
  if (!ROLES.includes(u.role)) throw new ApiError(403, "Not allowed.");
  return fieldWardScope(u);
}

export async function wardHoldingsWards(u: AdminTokenPayload) {
  const scope = await scopeFor(u);
  const { rows } = await pool.query<{ ward: string; n: number }>(
    `SELECT normalize_ward(ward) AS ward, count(*)::int AS n FROM properties
      WHERE ward IS NOT NULL AND duplicate_of_holding_no IS NULL ${scope ? `AND normalize_ward(ward) = ANY($1::text[])` : ""}
      GROUP BY 1`,
    scope ? [scope] : [],
  );
  return {
    wards: rows.sort((a, b) => (Number(a.ward) || 0) - (Number(b.ward) || 0) || a.ward.localeCompare(b.ward)),
    allWards: scope === null,
  };
}

export async function wardHoldingsList(
  u: AdminTokenPayload,
  ward: string,
): Promise<{ ward: string; holdings: WardHoldingRow[]; truncated: boolean }> {
  const scope = await scopeFor(u);
  const w = normalizeWard(ward);
  if (!w) throw ApiError.badRequest("Choose a ward.");
  if (scope && !scope.includes(w)) throw new ApiError(403, "That ward is not assigned to you.");
  const { rows } = await pool.query(
    `SELECT p.holding_no, p.old_holding_no, p.owner_name, NULLIF(concat_ws(' ', p.relation_type, p.relation_name), '') AS relative,
            NULLIF(btrim(p.address), '') AS address, p.mobile_no,
            (SELECT SUM(f.buildup_sqft) FROM floors f WHERE f.holding_no = p.holding_no AND COALESCE(f.closing_year, '') = '')::float AS sqft,
            (SELECT string_agg(DISTINCT f.usage_type, ', ') FROM floors f WHERE f.holding_no = p.holding_no AND COALESCE(f.closing_year, '') = '') AS usage,
            CASE WHEN p.holding_no LIKE 'MUNG-MIG-%' THEN 'Old record - details being entered'
                 WHEN p.is_disputed THEN 'Disputed' END AS note
       FROM properties p
      WHERE normalize_ward(p.ward) = $1 AND p.duplicate_of_holding_no IS NULL
      ORDER BY lower(NULLIF(btrim(p.address), '')) NULLS LAST,
               NULLIF(regexp_replace(p.holding_no, '[^0-9]', '', 'g'), '')::numeric NULLS LAST, p.holding_no
      LIMIT ${MAX_ROWS + 1}`,
    [w],
  );
  return {
    ward: w,
    holdings: rows.slice(0, MAX_ROWS).map((r) => ({
      holdingNo: r.holding_no,
      oldHoldingNo: r.old_holding_no,
      ownerName: r.owner_name,
      relative: r.relative,
      address: r.address,
      mobile: r.mobile_no,
      builtUpSqft: r.sqft,
      usage: r.usage,
      note: r.note,
    })),
    truncated: rows.length > MAX_ROWS,
  };
}
