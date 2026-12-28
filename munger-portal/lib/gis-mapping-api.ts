import { getAdminToken } from "./admin-auth";

const API_BASE_URL = process.env.NEXT_PUBLIC_PROPERTY_TAX_API_URL || "http://localhost:4000/api/v1";

async function call<T>(path: string, init: RequestInit = {}, fallback = "Request failed", onWait?: (secs: number) => void): Promise<T> {
  const token = getAdminToken();
  if (!token) throw new Error("Not logged in - please log in again.");
  let res: Response;
  for (let attempt = 0; ; attempt++) {
    res = await fetch(`${API_BASE_URL}/admin/gis${path}`, {
      ...init,
      headers: { Authorization: `Bearer ${token}`, ...(init.body ? { "Content-Type": "application/json" } : {}) },
    });
    // The server allows a limited number of requests a minute; a long upload waits and carries on.
    if (res.status !== 429 || attempt >= 8) break;
    const secs = Math.min(Math.max(Number(res.headers.get("retry-after")) || 20, 5), 65);
    onWait?.(secs);
    await new Promise((r) => setTimeout(r, secs * 1000));
  }
  if (!res.ok) {
    let msg = fallback;
    try {
      const b = await res.json();
      msg = b?.message || b?.error || fallback;
    } catch {
      /* keep fallback */
    }
    throw new Error(msg);
  }
  return res.json();
}
const post = <T>(path: string, body: unknown, fallback?: string) => call<T>(path, { method: "POST", body: JSON.stringify(body) }, fallback);

export type Layer = "parcel" | "building";
export type LatLngRing = [number, number][];

export interface GisPolygon {
  id: number;
  layer: Layer;
  source_id: string;
  parcel_id: string | null;
  copy_of: number | null;
  floor_label: string | null;
  ward: string | null;
  road_name: string | null;
  locality: string | null;
  land_use: string | null;
  label: string | null;
  plate_no: string | null;
  area_sqft: number | null;
  rings: LatLngRing[];
  mapped_holding: string | null;
  mapped_owner: string | null;
  pending_id: number | null;
  pending_action: "map" | "unmap" | null;
  pending_holding: string | null;
  pending_by: string | null;
  pending_by_username: string | null;
}

export interface WardProgress {
  ward: string;
  parcels: number;
  buildings: number;
  floor_copies: number;
  parcels_mapped: number;
  buildings_mapped: number;
  parcels_unmapped: number;
  pending: number;
  holdings: number;
  holdings_mapped: number;
  atps_name: string | null;
}

export interface HoldingInfo {
  holding_no: string;
  owner_name: string;
  address: string | null;
  ward: string | null;
  area_sqft: number | null;
  mobile_no: string | null;
  polygons: {
    id: number;
    layer: Layer;
    source_id: string;
    floor_label: string | null;
    ward: string | null;
    plate_no: string | null;
    state: string;
  }[];
}

export interface MapRequest {
  id: number;
  polygon_id: number;
  holding_no: string;
  action: "map" | "unmap";
  ward: string | null;
  remarks: string | null;
  status: "pending" | "approved" | "rejected" | "withdrawn";
  requested_by_name: string;
  requested_by_username: string;
  requested_at: string;
  decided_by_name: string | null;
  decided_at: string | null;
  decision_remarks: string | null;
  layer: Layer;
  source_id: string;
  floor_label: string | null;
  plate_no: string | null;
  area_sqft: number | null;
  land_use: string | null;
  label: string | null;
  locality: string | null;
  rings: LatLngRing[];
  owner_name: string | null;
  holding_area_sqft: number | null;
  holding_ward: string | null;
  holding_address: string | null;
}

export interface GisImport {
  id: number;
  layer: Layer;
  file_name: string;
  total_features: number;
  received: number;
  added: number;
  updated: number;
  status: "running" | "complete" | "stopped";
  started_by_name: string;
  started_at: string;
  finished_at: string | null;
}

export interface FeatureOut {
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
  rings: LatLngRing[];
}

export const fetchMyWards = () =>
  call<{ wards: string[]; progress: WardProgress[]; pending: number }>("/my-wards", {}, "Could not load the wards.");
export const fetchWardPolygons = (ward: string) =>
  call<{ ward: string; polygons: GisPolygon[] }>(`/wards/${encodeURIComponent(ward)}/polygons`, {}, "Could not load the map of this ward.");
export const searchPolygons = (q: string) => call<{ polygons: GisPolygon[] }>(`/search?q=${encodeURIComponent(q)}`, {}, "Search failed.");
export const lookupHolding = (h: string) => call<HoldingInfo>(`/holdings/${encodeURIComponent(h)}`, {}, "Holding not found.");
export const requestMap = (polygonId: number, holdingNo: string, remarks: string) =>
  post<{ requestId: number; holdingNo: string }>(`/polygons/${polygonId}/map`, { holdingNo, remarks }, "Could not send the mapping.");
export const requestUnmap = (polygonId: number, reason: string) =>
  post<{ requestId: number }>(`/polygons/${polygonId}/unmap`, { reason }, "Could not send the request.");
export const createFloorCopy = (polygonId: number, floorLabel: string, originalFloorLabel: string) =>
  post<{ id: number }>(
    `/polygons/${polygonId}/floor-copy`,
    { floorLabel, originalFloorLabel: originalFloorLabel || null },
    "Could not make the floor copy.",
  );
export const deleteFloorCopy = (polygonId: number) =>
  call<{ deleted: boolean }>(`/polygons/${polygonId}`, { method: "DELETE" }, "Could not remove the copy.");
export const fetchRequests = (status: string, ward: string, limit?: number) =>
  call<{ requests: MapRequest[]; pending: number }>(
    `/requests?${new URLSearchParams({ ...(status ? { status } : {}), ...(ward ? { ward } : {}), ...(limit ? { limit: String(limit) } : {}) })}`,
    {},
    "Could not load the requests.",
  );
export const withdrawRequest = (id: number) => post<{ withdrawn: boolean }>(`/requests/${id}/withdraw`, {}, "Could not withdraw.");
export const decideRequests = (ids: number[], approve: boolean, remarks: string) =>
  post<{ done: number[]; failed: { id: number; error: string }[] }>(
    `/requests/decide`,
    { ids, approve, remarks },
    "Could not save the decision.",
  );
export const fetchImports = () => call<{ imports: GisImport[] }>("/imports", {}, "Could not load the uploads.");
export const startImport = (layer: Layer, fileName: string, total: number) =>
  post<{ importId: number }>("/imports", { layer, fileName, total }, "Could not start the upload.");
export const sendImportBatch = (id: number, features: FeatureOut[], onWait?: (secs: number) => void) =>
  call<{ received: number; added: number; updated: number }>(
    `/imports/${id}/batch`,
    { method: "POST", body: JSON.stringify({ features }) },
    "A batch of polygons was refused.",
    onWait,
  );
export const finishImport = (id: number) => post<GisImport>(`/imports/${id}/finish`, {}, "Could not finish the upload.");
export const fetchAtps = () =>
  call<{ atps: { username: string; displayName: string; wards: string[] }[] }>("/atps", {}, "Could not load the ATPS list.");
export const setAtpsWards = (username: string, wards: string[]) =>
  post<{ wards: string[]; movedFrom: { ward: string; from: string }[] }>(
    `/atps/${encodeURIComponent(username)}/wards`,
    { wards },
    "Could not save the wards.",
  );
