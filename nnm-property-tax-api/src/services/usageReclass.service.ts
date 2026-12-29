/**
 * Usage type reclassification review (migration 231).
 *
 * Under the revised usage types (Dec 2026) some floors may be in the wrong type for their size - e.g. a shop below
 * 500 sq ft recorded in the "shops above 500 sq ft ..." type, or a godown of 1000-3000 sq ft recorded in the
 * "industry ... godown, warehouse" type. Such floors are flagged by their built-up area; area alone cannot tell a shop
 * from a restaurant or a godown from a workshop, so each flag is only a suggestion. The Tax Daroga approves it (or
 * picks another type, or records no change); the City Manager gives the final approval, and only then is the floor's
 * type changed and the holding's tax recalculated. Every review is kept.
 */
import type { PoolClient } from "pg";
import { pool } from "../config/db";
import { ApiError } from "../utils/ApiError";
import { normalizeWard } from "../utils/ward";
import { USE_TYPE_MULTIPLIER } from "../constants/taxRates";
import { propertyRepository } from "../repositories/property.repository";
import { calculateTax } from "./taxCalculation.service";
import { recalculateHolding } from "./taxRecalculation.service";
import type { AdminTokenPayload } from "../types/admin.types";

type Admin = Pick<AdminTokenPayload, "username" | "displayName" | "role">;

export const SHOP_TYPE = "shops above 500 sq ft, showroom, mall, cinema, multiplex, restaurant, guest house, godown(1000 to 3000 sq ft)";
export const COTTAGE_TYPE = "cottage industry/shop(upto 500 sq ft)/Godown(below 1000 sq ft)";
export const INDUSTRY_TYPE = "industry, workshop, storage, godown, warehouse";

/** The flagging rules, by the floor's built-up area (sq ft). */
const RULES_SQL = `CASE
    WHEN f.usage_type = $1 AND f.buildup_sqft < 500 THEN $2
    WHEN f.usage_type = $2 AND f.buildup_sqft >= 500 AND f.buildup_sqft <= 3000 THEN $1
    WHEN f.usage_type = $2 AND f.buildup_sqft > 3000 THEN $3
    WHEN f.usage_type = $3 AND f.buildup_sqft >= 1000 AND f.buildup_sqft <= 3000 THEN $1
    WHEN f.usage_type = $3 AND f.buildup_sqft < 1000 THEN $2
  END`;
const NOTES_SQL = `CASE
    WHEN f.usage_type = $1 AND f.buildup_sqft < 500 THEN 'Below 500 sq ft: a shop of this size is in the cottage industry / shop / small godown type.'
    WHEN f.usage_type = $2 AND f.buildup_sqft >= 500 AND f.buildup_sqft < 1000 THEN '500 sq ft or more: a shop of this size is in the shops above 500 sq ft type (a godown below 1000 sq ft or a cottage industry stays).'
    WHEN f.usage_type = $2 AND f.buildup_sqft >= 1000 AND f.buildup_sqft <= 3000 THEN '1000 to 3000 sq ft: a shop or godown of this size is in the shops above 500 sq ft / godown 1000-3000 sq ft type.'
    WHEN f.usage_type = $2 AND f.buildup_sqft > 3000 THEN 'Above 3000 sq ft: a godown of this size is in the industry / godown / warehouse type.'
    WHEN f.usage_type = $3 AND f.buildup_sqft >= 1000 AND f.buildup_sqft <= 3000 THEN 'If a godown: 1000 to 3000 sq ft is in the godown 1000-3000 sq ft type (an industry or workshop stays).'
    WHEN f.usage_type = $3 AND f.buildup_sqft < 1000 THEN 'If a godown: below 1000 sq ft is in the cottage industry / small godown type (an industry or workshop stays).'
  END`;

/**
 * Brings the review list up to date: closes open reviews whose floor has changed since (its type or area edited, or
 * the floor removed) and flags floors newly matching a rule. A floor already decided - no change, or changed to the
 * type it now has - is not flagged again unless its type or area changes.
 */
export async function refreshReviews(): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(231231)");
    // A floor gets a new id when its holding is saved again: follow it by holding + label + type + area.
    await client.query(
      `UPDATE usage_reclass_reviews r SET floor_id = f.id
         FROM floors f
        WHERE r.status IN ('pending_td', 'pending_cm') AND NOT EXISTS (SELECT 1 FROM floors x WHERE x.id = r.floor_id)
          AND f.holding_no = r.holding_no AND f.floor_label = r.floor_label AND f.usage_type = r.from_usage
          AND f.buildup_sqft = r.area_sqft AND f.closing_year IS NULL
          AND NOT EXISTS (SELECT 1 FROM usage_reclass_reviews o WHERE o.floor_id = f.id AND o.status IN ('pending_td', 'pending_cm'))`,
    );
    await client.query(
      `UPDATE usage_reclass_reviews r SET status = 'stale'
        WHERE r.status IN ('pending_td', 'pending_cm')
          AND NOT EXISTS (SELECT 1 FROM floors f WHERE f.id = r.floor_id AND f.usage_type = r.from_usage
                             AND f.buildup_sqft = r.area_sqft AND f.closing_year IS NULL)`,
    );
    await client.query(
      `INSERT INTO usage_reclass_reviews (holding_no, floor_id, floor_label, area_sqft, from_usage, suggested_usage, rule_note)
       SELECT f.holding_no, f.id, f.floor_label, f.buildup_sqft, f.usage_type, ${RULES_SQL}, ${NOTES_SQL}
         FROM floors f JOIN properties p ON p.holding_no = f.holding_no
        WHERE f.closing_year IS NULL AND f.usage_type IN ($1, $2, $3) AND ${RULES_SQL} IS NOT NULL
          AND NOT EXISTS (
                SELECT 1 FROM usage_reclass_reviews r
                 WHERE r.holding_no = f.holding_no AND r.floor_label = f.floor_label AND r.area_sqft = f.buildup_sqft
                   AND ((r.status IN ('pending_td', 'pending_cm') AND (r.floor_id = f.id OR r.from_usage = f.usage_type))
                        OR (r.status = 'no_change' AND r.from_usage = f.usage_type)
                        OR (r.status = 'approved' AND r.to_usage = f.usage_type)))
       ON CONFLICT DO NOTHING`,
      [SHOP_TYPE, COTTAGE_TYPE, INDUSTRY_TYPE],
    );
    await client.query("COMMIT");
  } catch (e) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw e;
  } finally {
    client.release();
  }
}

export async function reviewCounts(): Promise<{ pendingTd: number; pendingCm: number }> {
  await refreshReviews();
  const { rows } = await pool.query<{ td: number; cm: number }>(
    `SELECT count(*) FILTER (WHERE status = 'pending_td')::int AS td, count(*) FILTER (WHERE status = 'pending_cm')::int AS cm
       FROM usage_reclass_reviews`,
  );
  return { pendingTd: rows[0]?.td ?? 0, pendingCm: rows[0]?.cm ?? 0 };
}

const STATUSES = ["pending_td", "pending_cm", "approved", "no_change", "stale"];

/** The review list (open ones with the holding's annual tax now and with the change). */
export async function listReviews(opts: { status?: string; ward?: string; q?: string; limit?: number }) {
  await refreshReviews();
  const status = STATUSES.includes(opts.status ?? "") ? opts.status! : null;
  const ward = opts.ward?.trim() ? normalizeWard(opts.ward) : null;
  const q = opts.q?.trim() ? opts.q.trim().toUpperCase() : null;
  const limit = Math.min(Math.max(opts.limit ?? 300, 1), 1000);
  const { rows } = await pool.query(
    `SELECT r.id::int, r.holding_no, r.floor_id::int, r.floor_label, r.area_sqft::float8, r.from_usage, r.suggested_usage, r.rule_note,
            r.status, r.to_usage, r.flagged_at, r.td_by_name, r.td_at, r.td_remarks, r.cm_by_name, r.cm_at, r.cm_remarks,
            r.tax_before::float8, r.tax_after::float8, r.applied_at,
            p.owner_name, p.ward, p.address, p.tax_payable::float8 AS current_tax, f.const_type, f.occupancy
       FROM usage_reclass_reviews r JOIN properties p ON p.holding_no = r.holding_no
       LEFT JOIN floors f ON f.id = r.floor_id
      WHERE ($1::text IS NULL OR r.status = $1) AND ($2::text IS NULL OR p.ward = $2)
        AND ($3::text IS NULL OR upper(r.holding_no) LIKE '%' || $3 || '%' OR upper(p.owner_name) LIKE '%' || $3 || '%')
      ORDER BY CASE WHEN r.status IN ('pending_td', 'pending_cm') THEN 0 ELSE 1 END,
               CASE WHEN r.status IN ('pending_td', 'pending_cm') THEN p.ward END, r.holding_no, r.floor_label,
               coalesce(r.applied_at, r.cm_at, r.td_at) DESC NULLS LAST
      LIMIT $4`,
    [status, ward, q, limit],
  );
  const { rows: counts } = await pool.query<{ status: string; n: number }>(
    `SELECT status, count(*)::int AS n FROM usage_reclass_reviews GROUP BY status`,
  );
  // What the holding's annual tax would become with the suggested (or approved) type.
  const holdings = [
    ...new Set(rows.filter((r) => r.status === "pending_td" || r.status === "pending_cm").map((r) => r.holding_no as string)),
  ];
  const est = new Map<number, number>();
  for (const h of holdings) {
    const property = await propertyRepository.findByHoldingNo(h);
    if (!property) continue;
    const floors = await propertyRepository.findFloorsByHoldingNo(h);
    for (const r of rows.filter((x) => x.holding_no === h && (x.status === "pending_td" || x.status === "pending_cm"))) {
      const to = (r.status === "pending_cm" ? r.to_usage : r.suggested_usage) as string;
      const changed = floors.map((f) => (Number(f.id) === r.floor_id ? { ...f, usage_type: to } : f));
      est.set(r.id, Number(calculateTax(property, changed).currentTax));
    }
  }
  return {
    reviews: rows.map((r) => ({ ...r, estimated_tax: est.get(r.id) ?? null })),
    counts: Object.fromEntries(counts.map((c) => [c.status, c.n])),
    usageTypes: Object.entries(USE_TYPE_MULTIPLIER).map(([name, v]) => ({ name, factor: v.factor })),
  };
}

async function lockOpen(c: PoolClient, ids: number[], status: "pending_td" | "pending_cm") {
  const { rows } = await c.query<{
    id: string;
    holding_no: string;
    floor_id: string;
    floor_label: string;
    area_sqft: string;
    from_usage: string;
    suggested_usage: string;
    to_usage: string | null;
    td_by_name: string | null;
  }>(`SELECT * FROM usage_reclass_reviews WHERE id = ANY($1::bigint[]) AND status = $2 ORDER BY holding_no, id FOR UPDATE`, [ids, status]);
  return rows;
}

/**
 * Tax Daroga: approve the change (the suggested type, or - for one floor at a time - another type) and send it to the
 * City Manager, or record that no change is needed.
 */
export async function tdDecide(
  admin: Admin,
  ids: number[],
  decision: "change" | "no_change",
  usage: string | null,
  remarks: string | null,
) {
  if (admin.role !== "tax_daroga") throw new ApiError(403, "Only the Tax Daroga decides here.");
  if (usage && ids.length !== 1) throw ApiError.badRequest("Another type can be chosen for one floor at a time.");
  if (usage && !(usage in USE_TYPE_MULTIPLIER)) throw ApiError.badRequest("Unknown usage type.");
  await refreshReviews();
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const rows = await lockOpen(client, ids, "pending_td");
    for (const r of rows) {
      const to = decision === "change" ? (usage ?? r.suggested_usage) : null;
      if (to && to === r.from_usage)
        throw ApiError.badRequest(`Floor ${r.floor_label} of ${r.holding_no} already has that type - choose "No change".`);
      await client.query(
        `UPDATE usage_reclass_reviews SET status = $2, to_usage = $3, td_by_username = $4, td_by_name = $5, td_at = now(), td_remarks = $6
          WHERE id = $1`,
        [r.id, to ? "pending_cm" : "no_change", to, admin.username, admin.displayName, remarks?.trim() || null],
      );
    }
    await client.query("COMMIT");
    return { done: rows.length, skipped: ids.length - rows.length };
  } catch (e) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw e;
  } finally {
    client.release();
  }
}

/**
 * City Manager: final approval - the floor's type is changed and the holding's tax recalculated (stored figures and
 * the system-generated tax history) - or send the review back to the Tax Daroga with a reason.
 */
export async function cmDecide(admin: Admin, ids: number[], approve: boolean, remarks: string | null) {
  if (admin.role !== "city_manager") throw new ApiError(403, "Only the City Manager gives the final approval.");
  if (!approve && (remarks ?? "").trim().length < 3) throw ApiError.badRequest("Write why it is sent back.");
  await refreshReviews();
  if (!approve) {
    const { rowCount } = await pool.query(
      `UPDATE usage_reclass_reviews SET status = 'pending_td', cm_by_username = $2, cm_by_name = $3, cm_at = now(), cm_remarks = $4,
              to_usage = NULL
        WHERE id = ANY($1::bigint[]) AND status = 'pending_cm'`,
      [ids, admin.username, admin.displayName, remarks!.trim()],
    );
    return { done: rowCount ?? 0, failed: [] as { holdingNo: string; error: string }[] };
  }

  // Holding by holding: change its floors' types (reviews locked meanwhile), recalculate its tax, and only then mark the
  // reviews approved. If the recalculation fails the types are put back and the reviews stay with the City Manager.
  const { rows: target } = await pool.query<{ holding_no: string }>(
    `SELECT DISTINCT holding_no FROM usage_reclass_reviews WHERE id = ANY($1::bigint[]) AND status = 'pending_cm' ORDER BY holding_no`,
    [ids],
  );
  const failed: { holdingNo: string; error: string }[] = [];
  let done = 0;
  for (const { holding_no: holdingNo } of target) {
    let rs: Awaited<ReturnType<typeof lockOpen>> = [];
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      rs = (await lockOpen(client, ids, "pending_cm")).filter((r) => r.holding_no === holdingNo);
      for (const r of rs) {
        const { rowCount } = await client.query(
          `UPDATE floors SET usage_type = $2 WHERE id = $1 AND usage_type = $3 AND buildup_sqft = $4::numeric AND closing_year IS NULL`,
          [r.floor_id, r.to_usage, r.from_usage, r.area_sqft],
        );
        if (!rowCount) throw ApiError.badRequest(`floor ${r.floor_label} has changed since the review - refresh the list`);
      }
      await client.query("COMMIT");
    } catch (e) {
      await client.query("ROLLBACK").catch(() => undefined);
      failed.push({ holdingNo, error: e instanceof Error ? e.message : String(e) });
      client.release();
      continue;
    }
    client.release();
    if (!rs.length) continue;
    const changes = rs.map((r) => `${r.floor_label}: "${r.from_usage}" -> "${r.to_usage}"`).join("; ");
    try {
      const t = await recalculateHolding(
        holdingNo,
        "Usage type revision (Dec 2026)",
        admin.displayName,
        { usageReclassReviews: rs.map((r) => Number(r.id)) },
        `Usage type changed - ${changes}. Approved by ${rs[0]!.td_by_name ?? "Tax Daroga"} (Tax Daroga) and ${admin.displayName} (City Manager).`,
      );
      await pool.query(
        `UPDATE usage_reclass_reviews SET status = 'approved', cm_by_username = $2, cm_by_name = $3, cm_at = now(), cm_remarks = $4,
                tax_before = $5, tax_after = $6, applied_at = now()
          WHERE id = ANY($1::bigint[]) AND status = 'pending_cm'`,
        [rs.map((r) => r.id), admin.username, admin.displayName, remarks?.trim() || null, t.taxBefore, t.taxAfter],
      );
      done += rs.length;
    } catch (e) {
      for (const r of rs)
        await pool
          .query(`UPDATE floors SET usage_type = $3 WHERE id = $1 AND usage_type = $2`, [r.floor_id, r.to_usage, r.from_usage])
          .catch(() => undefined);
      failed.push({ holdingNo, error: `not changed - the tax could not be recalculated: ${e instanceof Error ? e.message : String(e)}` });
    }
  }
  return { done, failed };
}
