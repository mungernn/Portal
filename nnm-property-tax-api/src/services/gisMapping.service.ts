/**
 * GIS base map polygons mapped to holdings (migration 229).
 *
 * The city GIS base map (Parcel and Buildings layers) is uploaded from the portal: the browser reads the shapefile
 * zip, converts UTM 45N to lat/lng and sends the features here in batches. The ATPS of a ward then maps each polygon
 * to a holding number (or asks for a mapping to be removed); the Assistant Architect approves or rejects. A parcel
 * carrying several holdings gets a copy per holding with the floor written on it; a holding may have many polygons.
 */
import type { PoolClient } from "pg";
import { pool } from "../config/db";
import { ApiError } from "../utils/ApiError";
import { normalizeWard } from "../utils/ward";
import type { AdminTokenPayload } from "../types/admin.types";

export type Layer = "parcel" | "building";
type Admin = Pick<AdminTokenPayload, "username" | "displayName" | "role">;

const ATPS = "assistant_town_planning_supervisor";
const APPROVER = "assistant_architect";
const SEE_ALL = new Set([APPROVER, "commissioner", "deputy_commissioner", "city_manager"]);

async function withTx<T>(fn: (c: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const out = await fn(client);
    await client.query("COMMIT");
    return out;
  } catch (e) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw e;
  } finally {
    client.release();
  }
}

// ---------------------------------------------------------------- ATPS wards

export async function atpsWards(username: string): Promise<string[]> {
  const { rows } = await pool.query<{ ward: string }>(`SELECT ward FROM atps_wards WHERE atps_username = $1`, [username]);
  return rows.map((r) => r.ward);
}

/** The wards this login may see: every ward for the approver and senior officers, assigned wards for an ATPS. */
async function wardScope(admin: Admin): Promise<string[] | null> {
  if (SEE_ALL.has(admin.role)) return null;
  if (admin.role === ATPS) return atpsWards(admin.username);
  throw new ApiError(403, "Not available for your login.");
}

async function assertAtpsWard(admin: Admin, ward: string | null) {
  if (admin.role !== ATPS) throw new ApiError(403, "Only the ATPS of the ward maps polygons.");
  const mine = await atpsWards(admin.username);
  if (!ward || !mine.includes(normalizeWard(ward))) throw new ApiError(403, `Ward ${ward ?? "-"} is not assigned to you.`);
}

const wardNum = (w: string) => (/^\d+$/.test(w) ? Number(w) : Number.MAX_SAFE_INTEGER);

export async function listAtpsWithWards(): Promise<{ username: string; displayName: string; wards: string[] }[]> {
  const { rows } = await pool.query<{ username: string; display_name: string; wards: string[] | null }>(
    `SELECT a.username, a.display_name, array_remove(array_agg(w.ward), NULL) AS wards
       FROM admins a LEFT JOIN atps_wards w ON w.atps_username = a.username
      WHERE a.role = $1 AND a.active
      GROUP BY a.username, a.display_name ORDER BY a.display_name`,
    [ATPS],
  );
  return rows.map((r) => ({
    username: r.username,
    displayName: r.display_name,
    wards: (r.wards ?? []).sort((a, b) => wardNum(a) - wardNum(b) || a.localeCompare(b)),
  }));
}

/** Commissioner: the complete set of wards of one ATPS. A ward has one ATPS, so a ward taken from another moves. */
export async function setAtpsWards(username: string, wardsIn: string[], by: string) {
  const { rows } = await pool.query(`SELECT 1 FROM admins WHERE username = $1 AND role = $2 AND active`, [username, ATPS]);
  if (!rows[0]) throw ApiError.badRequest("Not an active ATPS account.");
  const wards = [...new Set(wardsIn.map(normalizeWard).filter(Boolean))];
  const movedFrom = await withTx(async (c) => {
    const { rows: taken } = await c.query<{ ward: string; display_name: string }>(
      `SELECT w.ward, a.display_name FROM atps_wards w JOIN admins a ON a.username = w.atps_username
        WHERE w.ward = ANY($1::varchar[]) AND w.atps_username <> $2`,
      [wards, username],
    );
    await c.query(`DELETE FROM atps_wards WHERE atps_username = $1 OR ward = ANY($2::varchar[])`, [username, wards]);
    for (const w of wards)
      await c.query(`INSERT INTO atps_wards (ward, atps_username, assigned_by) VALUES ($1, $2, $3)`, [w, username, by]);
    return taken.map((t) => ({ ward: t.ward, from: t.display_name }));
  });
  return { wards: (await atpsWards(username)).sort((a, b) => wardNum(a) - wardNum(b)), movedFrom };
}

// ---------------------------------------------------------------- upload

export interface FeatureIn {
  sourceId: string;
  parcelId?: string | null;
  ward?: string | null;
  roadName?: string | null;
  locality?: string | null;
  landUse?: string | null;
  label?: string | null;
  plateNo?: string | null;
  areaSqft?: number | null;
  attrs?: Record<string, unknown>;
  rings: [number, number][][];
}

// Munger lies around 25.37N 86.47E; anything far outside is a projection mistake, not a parcel.
const inBounds = (lat: number, lng: number) => lat > 24 && lat < 27 && lng > 85 && lng < 88;

export async function startImport(admin: Admin, layer: Layer, fileName: string, total: number) {
  // An earlier upload of this layer left unfinished (browser closed) is superseded by this one.
  await pool.query(`UPDATE gis_imports SET status = 'stopped', finished_at = now() WHERE layer = $1 AND status = 'running'`, [layer]);
  const { rows } = await pool.query<{ id: string }>(
    `INSERT INTO gis_imports (layer, file_name, total_features, started_by, started_by_name) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
    [layer, fileName.slice(0, 255), total, admin.username, admin.displayName],
  );
  return { importId: Number(rows[0]!.id) };
}

/** One batch of features of a running upload. A polygon already uploaded (same layer + id) is updated in place, so its
 * mappings stay; its floor copies take the new shape when the upload finishes. */
export async function importBatch(admin: Admin, importId: number, features: FeatureIn[]) {
  const { rows: imp } = await pool.query<{ layer: Layer; status: string }>(`SELECT layer, status FROM gis_imports WHERE id = $1`, [
    importId,
  ]);
  if (!imp[0]) throw ApiError.notFound("Upload not found.");
  if (imp[0].status !== "running") throw ApiError.badRequest("This upload is already finished.");
  const rows = features.map((f, i) => {
    const rings = f.rings
      .filter((r) => Array.isArray(r) && r.length >= 3)
      .map((r) => r.map(([lat, lng]) => [Math.round(lat * 1e7) / 1e7, Math.round(lng * 1e7) / 1e7] as [number, number]));
    const pts = rings.flat();
    if (!f.sourceId?.trim() || pts.length < 3) throw ApiError.badRequest(`Feature ${i + 1}: no id or no polygon.`);
    if (pts.length > 20000) throw ApiError.badRequest(`Feature ${f.sourceId}: too many points.`);
    if (!pts.every(([a, b]) => Number.isFinite(a) && Number.isFinite(b) && inBounds(a, b)))
      throw ApiError.badRequest(`Feature ${f.sourceId}: coordinates are not in Munger - is the file in UTM zone 45N?`);
    const lats = pts.map((p) => p[0]);
    const lngs = pts.map((p) => p[1]);
    const s = (v: unknown, n: number) => (typeof v === "string" && v.trim() && v.trim() !== "NA" ? v.trim().slice(0, n) : null);
    return {
      source_id: f.sourceId.trim().slice(0, 40),
      parcel_id: s(f.parcelId, 40),
      ward: s(f.ward, 16),
      road_name: s(f.roadName, 300),
      locality: s(f.locality, 500),
      land_use: s(f.landUse, 300),
      label: s(f.label, 300),
      plate_no: s(f.plateNo, 40),
      area_sqft: typeof f.areaSqft === "number" && Number.isFinite(f.areaSqft) ? Math.round(f.areaSqft * 100) / 100 : null,
      attrs: f.attrs ?? {},
      rings,
      min_lat: Math.min(...lats),
      max_lat: Math.max(...lats),
      min_lng: Math.min(...lngs),
      max_lng: Math.max(...lngs),
    };
  });
  return withTx(async (c) => {
    const { rows: res } = await c.query<{ added: boolean }>(
      `INSERT INTO gis_polygons (layer, source_id, parcel_id, ward, road_name, locality, land_use, label, plate_no, area_sqft, attrs, rings,
                                 min_lat, min_lng, max_lat, max_lng, import_id, created_by)
       SELECT $1, x.source_id, x.parcel_id, x.ward, x.road_name, x.locality, x.land_use, x.label, x.plate_no, x.area_sqft, x.attrs, x.rings,
              x.min_lat, x.min_lng, x.max_lat, x.max_lng, $2, $3
         FROM jsonb_to_recordset($4::jsonb) AS x(source_id text, parcel_id text, ward text, road_name text, locality text, land_use text,
              label text, plate_no text, area_sqft numeric, attrs jsonb, rings jsonb, min_lat float8, min_lng float8, max_lat float8, max_lng float8)
       ON CONFLICT (layer, source_id) WHERE copy_of IS NULL DO UPDATE SET
              parcel_id = EXCLUDED.parcel_id, ward = EXCLUDED.ward, road_name = EXCLUDED.road_name, locality = EXCLUDED.locality,
              land_use = EXCLUDED.land_use, label = EXCLUDED.label, plate_no = EXCLUDED.plate_no, area_sqft = EXCLUDED.area_sqft,
              attrs = EXCLUDED.attrs, rings = EXCLUDED.rings, min_lat = EXCLUDED.min_lat, min_lng = EXCLUDED.min_lng,
              max_lat = EXCLUDED.max_lat, max_lng = EXCLUDED.max_lng, import_id = EXCLUDED.import_id, updated_at = now()
       RETURNING (xmax = 0) AS added`,
      [imp[0]!.layer, importId, admin.username, JSON.stringify(rows)],
    );
    const added = res.filter((r) => r.added).length;
    await c.query(`UPDATE gis_imports SET received = received + $2, added = added + $3, updated = updated + $4 WHERE id = $1`, [
      importId,
      rows.length,
      added,
      res.length - added,
    ]);
    return { received: rows.length, added, updated: res.length - added };
  });
}

export async function finishImport(importId: number) {
  return withTx(async (c) => {
    const { rows } = await c.query(
      `UPDATE gis_imports SET status = 'complete', finished_at = now() WHERE id = $1 AND status = 'running' RETURNING *`,
      [importId],
    );
    if (!rows[0]) throw ApiError.badRequest("Upload not found or already finished.");
    // Floor copies follow the shape and details of their original.
    await c.query(
      `UPDATE gis_polygons c SET rings = o.rings, min_lat = o.min_lat, min_lng = o.min_lng, max_lat = o.max_lat, max_lng = o.max_lng,
              ward = o.ward, road_name = o.road_name, locality = o.locality, land_use = o.land_use, label = o.label,
              plate_no = o.plate_no, area_sqft = o.area_sqft, attrs = o.attrs, parcel_id = o.parcel_id, updated_at = now()
         FROM gis_polygons o WHERE c.copy_of = o.id AND o.import_id = $1`,
      [importId],
    );
    return rows[0];
  });
}

export async function listImports() {
  const { rows } = await pool.query(`SELECT * FROM gis_imports ORDER BY id DESC LIMIT 50`);
  return rows;
}

// ---------------------------------------------------------------- map data

const POLY_COLS = `p.id::int, p.layer, p.source_id, p.parcel_id, p.copy_of::int, p.floor_label, p.ward, p.road_name, p.locality, p.land_use,
  p.label, p.plate_no, p.area_sqft::float8, p.rings,
  ph.holding_no AS mapped_holding, mp.owner_name AS mapped_owner,
  rq.id::int AS pending_id, rq.action AS pending_action, rq.holding_no AS pending_holding, rq.requested_by_name AS pending_by, rq.requested_by_username AS pending_by_username`;
const POLY_JOINS = `LEFT JOIN gis_polygon_holdings ph ON ph.polygon_id = p.id
  LEFT JOIN properties mp ON mp.holding_no = ph.holding_no
  LEFT JOIN gis_holding_map_requests rq ON rq.polygon_id = p.id AND rq.status = 'pending'`;

/** All polygons of one ward (both layers, with floor copies), coloured on the map by their mapping state. */
export async function wardPolygons(admin: Admin, wardIn: string) {
  const ward = normalizeWard(wardIn);
  const scope = await wardScope(admin);
  if (scope && !scope.includes(ward)) throw new ApiError(403, `Ward ${ward} is not assigned to you.`);
  const { rows } = await pool.query(`SELECT ${POLY_COLS} FROM gis_polygons p ${POLY_JOINS} WHERE p.ward = $1 ORDER BY p.layer DESC, p.id`, [
    ward,
  ]);
  return { ward, polygons: rows };
}

/** Find polygons by holding number, parcel id, building id or 2015 number plate (within the login's wards). */
export async function searchPolygons(admin: Admin, qIn: string) {
  const q = qIn.trim().toUpperCase();
  if (q.length < 3) throw ApiError.badRequest("Type at least 3 characters.");
  const scope = await wardScope(admin);
  const { rows } = await pool.query(
    `SELECT ${POLY_COLS} FROM gis_polygons p ${POLY_JOINS}
      WHERE (p.source_id = $1 OR p.parcel_id = $1 OR upper(p.plate_no) = $1 OR upper(ph.holding_no) = $1 OR upper(rq.holding_no) = $1
             OR p.id IN (SELECT polygon_id FROM gis_polygon_holdings WHERE upper(holding_no) = $1))
        AND ($2::varchar[] IS NULL OR p.ward = ANY($2::varchar[]))
      ORDER BY p.id LIMIT 50`,
    [q, scope],
  );
  return rows;
}

/** A holding's details and every polygon mapped (or waiting) for it - for the ATPS before mapping. */
export async function holdingLookup(holdingNoIn: string) {
  const { rows } = await pool.query(
    `SELECT holding_no, owner_name, address, ward, area_sqft::float8, mobile_no
       FROM properties WHERE upper(holding_no) = upper($1)`,
    [holdingNoIn.trim()],
  );
  if (!rows[0]) throw ApiError.notFound(`Holding ${holdingNoIn.trim()} not found.`);
  const h = rows[0];
  const { rows: polys } = await pool.query(
    `SELECT p.id::int, p.layer, p.source_id, p.floor_label, p.ward, p.plate_no, 'approved' AS state
       FROM gis_polygon_holdings ph JOIN gis_polygons p ON p.id = ph.polygon_id WHERE ph.holding_no = $1
     UNION ALL
     SELECT p.id::int, p.layer, p.source_id, p.floor_label, p.ward, p.plate_no, 'pending ' || r.action
       FROM gis_holding_map_requests r JOIN gis_polygons p ON p.id = r.polygon_id WHERE r.holding_no = $1 AND r.status = 'pending'`,
    [h.holding_no],
  );
  return { ...h, mobile_no: h.mobile_no ? String(h.mobile_no).replace(/^(\d{2})\d+(\d{2})$/, "$1******$2") : null, polygons: polys };
}

// ---------------------------------------------------------------- ATPS actions

async function polygonFor(c: PoolClient | typeof pool, id: number, lock = false) {
  const { rows } = await c.query<{
    id: string;
    layer: Layer;
    ward: string | null;
    copy_of: string | null;
    source_id: string;
    floor_label: string | null;
  }>(`SELECT id, layer, ward, copy_of, source_id, floor_label FROM gis_polygons WHERE id = $1 ${lock ? "FOR UPDATE" : ""}`, [id]);
  if (!rows[0]) throw ApiError.notFound("Polygon not found.");
  return rows[0];
}

/** ATPS: ask for a polygon to be mapped to a holding. */
export async function requestMap(admin: Admin, polygonId: number, holdingNoIn: string, remarks: string | null) {
  return withTx(async (c) => {
    const p = await polygonFor(c, polygonId, true);
    await assertAtpsWard(admin, p.ward);
    const { rows: h } = await c.query<{ holding_no: string }>(`SELECT holding_no FROM properties WHERE upper(holding_no) = upper($1)`, [
      holdingNoIn.trim(),
    ]);
    if (!h[0]) throw ApiError.badRequest(`Holding ${holdingNoIn.trim()} not found.`);
    const holdingNo = h[0].holding_no;
    const { rows: cur } = await c.query<{ holding_no: string }>(`SELECT holding_no FROM gis_polygon_holdings WHERE polygon_id = $1`, [
      polygonId,
    ]);
    if (cur[0])
      throw ApiError.badRequest(
        `This polygon is already mapped to ${cur[0].holding_no}. For another holding on the same plot make a floor copy, or ask for the mapping to be removed.`,
      );
    const { rows: pend } = await c.query(`SELECT 1 FROM gis_holding_map_requests WHERE polygon_id = $1 AND status = 'pending'`, [
      polygonId,
    ]);
    if (pend[0]) throw ApiError.badRequest("A request for this polygon is already waiting for the Assistant Architect.");
    // The same holding twice on one plot (original and its floor copies) is a slip, not a second floor.
    const root = Number(p.copy_of ?? p.id);
    const { rows: dup } = await c.query<{ floor_label: string | null }>(
      `SELECT p.floor_label FROM gis_polygons p
        WHERE (p.id = $1 OR p.copy_of = $1) AND p.id <> $2
          AND (EXISTS (SELECT 1 FROM gis_polygon_holdings x WHERE x.polygon_id = p.id AND x.holding_no = $3)
               OR EXISTS (SELECT 1 FROM gis_holding_map_requests x WHERE x.polygon_id = p.id AND x.holding_no = $3 AND x.status = 'pending' AND x.action = 'map'))`,
      [root, polygonId, holdingNo],
    );
    if (dup[0]) throw ApiError.badRequest(`${holdingNo} is already on this plot${dup[0].floor_label ? ` (${dup[0].floor_label})` : ""}.`);
    const { rows } = await c.query<{ id: string }>(
      `INSERT INTO gis_holding_map_requests (polygon_id, holding_no, action, ward, remarks, requested_by_username, requested_by_name)
       VALUES ($1, $2, 'map', $3, $4, $5, $6) RETURNING id`,
      [polygonId, holdingNo, p.ward, remarks?.trim() || null, admin.username, admin.displayName],
    );
    return { requestId: Number(rows[0]!.id), holdingNo };
  });
}

/** ATPS: ask for a wrong mapping to be removed (the reason is required). */
export async function requestUnmap(admin: Admin, polygonId: number, reason: string) {
  if (reason.trim().length < 5) throw ApiError.badRequest("Write why the mapping is wrong.");
  return withTx(async (c) => {
    const p = await polygonFor(c, polygonId, true);
    await assertAtpsWard(admin, p.ward);
    const { rows: cur } = await c.query<{ holding_no: string }>(`SELECT holding_no FROM gis_polygon_holdings WHERE polygon_id = $1`, [
      polygonId,
    ]);
    if (!cur[0]) throw ApiError.badRequest("This polygon is not mapped.");
    const { rows: pend } = await c.query(`SELECT 1 FROM gis_holding_map_requests WHERE polygon_id = $1 AND status = 'pending'`, [
      polygonId,
    ]);
    if (pend[0]) throw ApiError.badRequest("A request for this polygon is already waiting for the Assistant Architect.");
    const { rows } = await c.query<{ id: string }>(
      `INSERT INTO gis_holding_map_requests (polygon_id, holding_no, action, ward, remarks, requested_by_username, requested_by_name)
       VALUES ($1, $2, 'unmap', $3, $4, $5, $6) RETURNING id`,
      [polygonId, cur[0].holding_no, p.ward, reason.trim(), admin.username, admin.displayName],
    );
    return { requestId: Number(rows[0]!.id) };
  });
}

/** ATPS: take back one of their own requests still waiting. */
export async function withdrawRequest(admin: Admin, requestId: number) {
  const { rowCount } = await pool.query(
    `UPDATE gis_holding_map_requests SET status = 'withdrawn', decided_at = now(), decided_by_username = $2, decided_by_name = $3
      WHERE id = $1 AND status = 'pending' AND requested_by_username = $2`,
    [requestId, admin.username, admin.displayName],
  );
  if (!rowCount) throw ApiError.badRequest("Only your own request still waiting can be withdrawn.");
  return { withdrawn: true };
}

/** ATPS: a copy of a polygon with the floor written on it, for one more holding on the same plot. */
export async function createFloorCopy(admin: Admin, polygonId: number, floorLabel: string, originalFloorLabel: string | null) {
  const label = floorLabel.trim();
  if (label.length < 1 || label.length > 60) throw ApiError.badRequest("Write the floor (e.g. First Floor, Flat 2B).");
  return withTx(async (c) => {
    const p = await polygonFor(c, polygonId, true);
    const root = p.copy_of ? await polygonFor(c, Number(p.copy_of), true) : p;
    await assertAtpsWard(admin, root.ward);
    const orig = originalFloorLabel?.trim();
    if (orig && !root.floor_label)
      await c.query(`UPDATE gis_polygons SET floor_label = $2, updated_at = now() WHERE id = $1`, [root.id, orig.slice(0, 60)]);
    const { rows: clash } = await c.query(`SELECT 1 FROM gis_polygons WHERE (id = $1 OR copy_of = $1) AND lower(floor_label) = lower($2)`, [
      root.id,
      label,
    ]);
    if (clash[0]) throw ApiError.badRequest(`"${label}" already exists on this plot.`);
    const { rows } = await c.query<{ id: string }>(
      `INSERT INTO gis_polygons (layer, source_id, parcel_id, copy_of, floor_label, ward, road_name, locality, land_use, label, plate_no, area_sqft,
                                 attrs, rings, min_lat, min_lng, max_lat, max_lng, import_id, created_by)
       SELECT layer, source_id, parcel_id, id, $2, ward, road_name, locality, land_use, label, plate_no, area_sqft,
              attrs, rings, min_lat, min_lng, max_lat, max_lng, import_id, $3
         FROM gis_polygons WHERE id = $1 RETURNING id`,
      [root.id, label, admin.username],
    );
    return { id: Number(rows[0]!.id), copyOf: Number(root.id), floorLabel: label };
  });
}

/** ATPS: remove a floor copy made by mistake - only one never used in any request. */
export async function deleteFloorCopy(admin: Admin, polygonId: number) {
  return withTx(async (c) => {
    const p = await polygonFor(c, polygonId, true);
    if (!p.copy_of) throw ApiError.badRequest("Only a floor copy can be removed, not the base map polygon.");
    await assertAtpsWard(admin, p.ward);
    const { rows } = await c.query(`SELECT 1 FROM gis_holding_map_requests WHERE polygon_id = $1`, [polygonId]);
    if (rows[0])
      throw ApiError.badRequest("This floor copy has a mapping on record and is kept. Ask for the mapping to be removed instead.");
    await c.query(`DELETE FROM gis_polygons WHERE id = $1`, [polygonId]);
    return { deleted: true };
  });
}

// ---------------------------------------------------------------- approval

export async function listRequests(admin: Admin, opts: { status?: string; ward?: string; limit?: number }) {
  const scope = await wardScope(admin);
  const status = ["pending", "approved", "rejected", "withdrawn"].includes(opts.status ?? "") ? opts.status : null;
  const ward = opts.ward ? normalizeWard(opts.ward) : null;
  const { rows } = await pool.query(
    `SELECT r.id::int, r.polygon_id::int, r.holding_no, r.action, r.ward, r.remarks, r.status, r.requested_by_name, r.requested_by_username,
            r.requested_at, r.decided_by_name, r.decided_at, r.decision_remarks,
            p.layer, p.source_id, p.floor_label, p.plate_no, p.area_sqft::float8, p.land_use, p.label, p.locality, p.rings,
            h.owner_name, h.area_sqft::float8 AS holding_area_sqft, h.ward AS holding_ward, h.address AS holding_address
       FROM gis_holding_map_requests r JOIN gis_polygons p ON p.id = r.polygon_id
       LEFT JOIN properties h ON h.holding_no = r.holding_no
      WHERE ($1::text IS NULL OR r.status = $1) AND ($2::text IS NULL OR r.ward = $2)
        AND ($3::varchar[] IS NULL OR r.ward = ANY($3::varchar[]))
      ORDER BY CASE WHEN r.status = 'pending' THEN r.requested_at END ASC, r.decided_at DESC NULLS LAST, r.id DESC
      LIMIT $4`,
    [status, ward, scope, Math.min(Math.max(opts.limit ?? 300, 1), 1000)],
  );
  return rows;
}

export async function pendingCount(): Promise<number> {
  const { rows } = await pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM gis_holding_map_requests WHERE status = 'pending'`);
  return rows[0]?.n ?? 0;
}

/** Assistant Architect: approve or reject one or more waiting requests. Each is decided on its own; any that cannot be
 * approved any more (e.g. the polygon got mapped meanwhile) is reported back and left waiting. */
export async function decideRequests(admin: Admin, ids: number[], approve: boolean, remarks: string | null) {
  if (admin.role !== APPROVER) throw new ApiError(403, "Only the Assistant Architect decides polygon mappings.");
  if (!approve && (remarks ?? "").trim().length < 3) throw ApiError.badRequest("Write why the mapping is rejected.");
  const done: number[] = [];
  const failed: { id: number; error: string }[] = [];
  for (const id of [...new Set(ids)]) {
    try {
      await withTx(async (c) => {
        const { rows } = await c.query<{ polygon_id: string; holding_no: string; action: "map" | "unmap" }>(
          `SELECT polygon_id, holding_no, action FROM gis_holding_map_requests WHERE id = $1 AND status = 'pending' FOR UPDATE`,
          [id],
        );
        const r = rows[0];
        if (!r) throw ApiError.badRequest("No longer waiting.");
        if (approve) {
          await c.query(`SELECT 1 FROM gis_polygons WHERE id = $1 FOR UPDATE`, [r.polygon_id]);
          if (r.action === "map") {
            const { rows: cur } = await c.query<{ holding_no: string }>(
              `SELECT holding_no FROM gis_polygon_holdings WHERE polygon_id = $1`,
              [r.polygon_id],
            );
            if (cur[0]) throw ApiError.badRequest(`Polygon already mapped to ${cur[0].holding_no}.`);
            await c.query(`INSERT INTO gis_polygon_holdings (polygon_id, holding_no, request_id, approved_by) VALUES ($1, $2, $3, $4)`, [
              r.polygon_id,
              r.holding_no,
              id,
              admin.displayName,
            ]);
          } else {
            const { rowCount } = await c.query(`DELETE FROM gis_polygon_holdings WHERE polygon_id = $1 AND holding_no = $2`, [
              r.polygon_id,
              r.holding_no,
            ]);
            if (!rowCount) throw ApiError.badRequest("The mapping to be removed is no longer there.");
          }
        }
        await c.query(
          `UPDATE gis_holding_map_requests SET status = $2, decided_by_username = $3, decided_by_name = $4, decided_at = now(), decision_remarks = $5
            WHERE id = $1`,
          [id, approve ? "approved" : "rejected", admin.username, admin.displayName, remarks?.trim() || null],
        );
      });
      done.push(id);
    } catch (e) {
      failed.push({ id, error: e instanceof Error ? e.message : "Failed" });
    }
  }
  return { done, failed };
}

// ---------------------------------------------------------------- progress

/** Ward-wise progress: polygons on the base map, how many are mapped / waiting, holdings of the ward that have a polygon. */
export async function wardProgress(admin: Admin) {
  const scope = await wardScope(admin);
  const { rows } = await pool.query(
    `WITH poly AS (
       SELECT p.ward,
              count(*) FILTER (WHERE p.layer = 'parcel' AND p.copy_of IS NULL)::int AS parcels,
              count(*) FILTER (WHERE p.layer = 'building' AND p.copy_of IS NULL)::int AS buildings,
              count(*) FILTER (WHERE p.copy_of IS NOT NULL)::int AS floor_copies,
              count(ph.polygon_id) FILTER (WHERE p.layer = 'parcel')::int AS parcels_mapped,
              count(ph.polygon_id) FILTER (WHERE p.layer = 'building')::int AS buildings_mapped,
              count(*) FILTER (WHERE p.layer = 'parcel' AND p.copy_of IS NULL AND ph.polygon_id IS NULL
                                 AND NOT EXISTS (SELECT 1 FROM gis_polygons c JOIN gis_polygon_holdings x ON x.polygon_id = c.id WHERE c.copy_of = p.id))::int
                AS parcels_unmapped
         FROM gis_polygons p LEFT JOIN gis_polygon_holdings ph ON ph.polygon_id = p.id
        WHERE p.ward IS NOT NULL GROUP BY p.ward),
     pend AS (SELECT ward, count(*)::int AS pending FROM gis_holding_map_requests WHERE status = 'pending' GROUP BY ward),
     hold AS (SELECT ward, count(*)::int AS holdings,
                     count(*) FILTER (WHERE EXISTS (SELECT 1 FROM gis_polygon_holdings x WHERE x.holding_no = pr.holding_no))::int AS holdings_mapped
                FROM properties pr WHERE ward IS NOT NULL GROUP BY ward)
     SELECT poly.*, coalesce(pend.pending, 0) AS pending, coalesce(hold.holdings, 0) AS holdings, coalesce(hold.holdings_mapped, 0) AS holdings_mapped,
            a.display_name AS atps_name
       FROM poly LEFT JOIN pend ON pend.ward = poly.ward LEFT JOIN hold ON hold.ward = poly.ward
       LEFT JOIN atps_wards aw ON aw.ward = poly.ward LEFT JOIN admins a ON a.username = aw.atps_username
      WHERE $1::varchar[] IS NULL OR poly.ward = ANY($1::varchar[])`,
    [scope],
  );
  return rows.sort((a, b) => wardNum(a.ward) - wardNum(b.ward) || String(a.ward).localeCompare(String(b.ward)));
}
