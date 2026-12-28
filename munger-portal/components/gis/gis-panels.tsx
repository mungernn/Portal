"use client";

import { useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, Copy, Loader2, Search, Trash2, XCircle } from "lucide-react";
import {
  createFloorCopy,
  decideRequests,
  deleteFloorCopy,
  fetchAtps,
  fetchRequests,
  lookupHolding,
  requestMap,
  requestUnmap,
  setAtpsWards,
  withdrawRequest,
  type GisPolygon,
  type HoldingInfo,
  type LatLngRing,
  type MapRequest,
  type WardProgress,
} from "@/lib/gis-mapping-api";

const input = "rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-nnm-blue focus:outline-none";
const btn = "inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-semibold disabled:opacity-50";
const dt = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }) : "-";
const sqft = (n: number | null | undefined) => (n == null ? "-" : `${Math.round(n).toLocaleString("en-IN")} sq ft`);
const errMsg = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong.");

/** Small outline of a polygon (for lists). */
export function PolygonThumb({ rings, size = 72 }: { rings: LatLngRing[]; size?: number }) {
  const pts = rings.flat();
  if (!pts.length) return null;
  const lats = pts.map((p) => p[0]);
  const lngs = pts.map((p) => p[1]);
  const [a, b, c, d] = [Math.min(...lats), Math.max(...lats), Math.min(...lngs), Math.max(...lngs)];
  const k = Math.cos((((a + b) / 2) * Math.PI) / 180); // shrink longitude to keep the shape
  const w = (d - c) * k || 1e-9;
  const h = b - a || 1e-9;
  const s = (size - 8) / Math.max(w, h);
  const path = rings
    .map(
      (r) =>
        "M" +
        r
          .map(
            ([lat, lng]) =>
              `${(4 + (lng - c) * k * s + (size - 8 - w * s) / 2).toFixed(1)},${(4 + (b - lat) * s + (size - 8 - h * s) / 2).toFixed(1)}`,
          )
          .join("L") +
        "Z",
    )
    .join("");
  return (
    <svg width={size} height={size} className="shrink-0 rounded border border-slate-200 bg-slate-50">
      <path d={path} fill="#bbf7d0" stroke="#15803d" strokeWidth={1.2} fillRule="evenodd" />
    </svg>
  );
}

function HoldingCard({ h, polygonWard, polygonArea }: { h: HoldingInfo; polygonWard: string | null; polygonArea: number | null }) {
  const wardDiff = polygonWard && h.ward && polygonWard !== h.ward;
  return (
    <div className="space-y-1 rounded-md border border-slate-200 bg-slate-50 p-2 text-xs">
      <p className="text-sm font-semibold">
        {h.holding_no} - {h.owner_name}
      </p>
      <p>{h.address ?? "-"}</p>
      <p>
        Ward {h.ward ?? "-"} · Plot area on record {sqft(h.area_sqft)} · Polygon {sqft(polygonArea)}
      </p>
      {wardDiff && (
        <p className="flex items-center gap-1 font-semibold text-amber-700">
          <AlertTriangle className="h-3.5 w-3.5" /> The holding is in ward {h.ward}, the polygon in ward {polygonWard}.
        </p>
      )}
      {h.polygons.length > 0 && (
        <p className="text-slate-600">
          Already on:{" "}
          {h.polygons
            .map((p) => `${p.layer} ${p.plate_no ?? p.source_id}${p.floor_label ? ` (${p.floor_label})` : ""} - ${p.state}`)
            .join("; ")}
        </p>
      )}
    </div>
  );
}

/** One polygon or floor copy: its mapping and what the ATPS can do with it. */
function Entry({ p, canAct, me, onChanged }: { p: GisPolygon; canAct: boolean; me: string; onChanged: (msg: string) => void }) {
  const [holding, setHolding] = useState("");
  const [info, setInfo] = useState<HoldingInfo | null>(null);
  const [text, setText] = useState("");
  const [mode, setMode] = useState<"map" | "unmap" | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (f: () => Promise<string>) => {
    setBusy(true);
    setError(null);
    try {
      const msg = await f();
      setMode(null);
      setInfo(null);
      setHolding("");
      setText("");
      onChanged(msg);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  };
  const title = p.floor_label ? p.floor_label : p.copy_of ? "Floor copy" : "Whole plot";
  return (
    <div className="space-y-2 rounded-md border border-slate-200 p-2.5 text-sm">
      <div className="flex items-center justify-between gap-2">
        <span className="font-semibold">{title}</span>
        {p.copy_of && <span className="text-xs text-slate-500">copy</span>}
      </div>
      {p.mapped_holding ? (
        <p className="flex items-center gap-1.5 text-green-800">
          <CheckCircle2 className="h-4 w-4" /> {p.mapped_holding} - {p.mapped_owner ?? ""}
        </p>
      ) : (
        <p className="text-slate-500">Not mapped</p>
      )}
      {p.pending_id && (
        <p className="rounded bg-amber-50 px-2 py-1 text-xs text-amber-800">
          Waiting for the Assistant Architect: {p.pending_action === "map" ? `map to ${p.pending_holding}` : `remove ${p.pending_holding}`}{" "}
          (by {p.pending_by})
        </p>
      )}
      {error && <p className="text-xs text-red-700">{error}</p>}
      {canAct && (
        <div className="flex flex-wrap gap-2">
          {!p.mapped_holding && !p.pending_id && mode !== "map" && (
            <button className={`${btn} bg-nnm-blue text-white`} onClick={() => setMode("map")}>
              Map to a holding
            </button>
          )}
          {p.mapped_holding && !p.pending_id && mode !== "unmap" && (
            <button className={`${btn} border border-red-300 text-red-700`} onClick={() => setMode("unmap")}>
              Mapping is wrong - remove
            </button>
          )}
          {p.pending_id && p.pending_by_username === me && (
            <button
              className={`${btn} border border-slate-300`}
              disabled={busy}
              onClick={() => run(async () => (await withdrawRequest(p.pending_id!), "Request withdrawn."))}
            >
              Withdraw request
            </button>
          )}
          {p.copy_of && !p.mapped_holding && !p.pending_id && (
            <button
              className={`${btn} border border-slate-300 text-slate-600`}
              disabled={busy}
              onClick={() => run(async () => (await deleteFloorCopy(p.id), "Floor copy removed."))}
            >
              <Trash2 className="h-3.5 w-3.5" /> Remove copy
            </button>
          )}
        </div>
      )}
      {mode === "map" && (
        <div className="space-y-2">
          <div className="flex gap-2">
            <input
              value={holding}
              onChange={(e) => {
                setHolding(e.target.value);
                setInfo(null);
              }}
              placeholder="Holding number"
              aria-label="Holding number"
              className={`${input} w-40`}
            />
            <button
              className={`${btn} border border-slate-300`}
              disabled={busy || !holding.trim()}
              onClick={async () => {
                setError(null);
                try {
                  setInfo(await lookupHolding(holding.trim()));
                } catch (e) {
                  setError(errMsg(e));
                }
              }}
            >
              <Search className="h-3.5 w-3.5" /> Check
            </button>
          </div>
          {info && (
            <>
              <HoldingCard h={info} polygonWard={p.ward} polygonArea={p.area_sqft} />
              <input
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder="Remarks (optional)"
                className={`${input} w-full`}
              />
              <div className="flex gap-2">
                <button
                  className={`${btn} bg-nnm-blue text-white`}
                  disabled={busy}
                  onClick={() =>
                    run(
                      async () =>
                        `${(await requestMap(p.id, info.holding_no, text)).holdingNo} sent to the Assistant Architect for approval.`,
                    )
                  }
                >
                  {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />} Send for approval
                </button>
                <button className={`${btn} border border-slate-300`} onClick={() => setMode(null)}>
                  Cancel
                </button>
              </div>
            </>
          )}
        </div>
      )}
      {mode === "unmap" && (
        <div className="space-y-2">
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={2}
            placeholder="Why is the mapping wrong?"
            className={`${input} w-full`}
          />
          <div className="flex gap-2">
            <button
              className={`${btn} bg-red-600 text-white`}
              disabled={busy || text.trim().length < 5}
              onClick={() => run(async () => (await requestUnmap(p.id, text), "Removal sent to the Assistant Architect for approval."))}
            >
              Send for approval
            </button>
            <button className={`${btn} border border-slate-300`} onClick={() => setMode(null)}>
              Cancel
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/** Side panel for the selected polygon: its details, the whole plot and its floor copies, and the ATPS actions. */
export function PolygonPanel({
  group,
  canAct,
  me,
  onChanged,
}: {
  group: GisPolygon[];
  canAct: boolean;
  me: string;
  onChanged: (msg: string) => void;
}) {
  const root = group[0]!;
  const [floor, setFloor] = useState("");
  const [origFloor, setOrigFloor] = useState("");
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setAdding(false);
    setFloor("");
    setOrigFloor("");
    setError(null);
  }, [root.id]);
  return (
    <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-3 text-sm">
      <div>
        <p className="text-xs font-semibold uppercase text-slate-500">{root.layer === "parcel" ? "Parcel (plot)" : "Building footprint"}</p>
        <p className="font-mono font-semibold">{root.plate_no ?? root.source_id}</p>
        <p className="text-xs text-slate-500">
          {root.layer === "parcel" ? "Parcel" : "Building"} ID {root.source_id}
          {root.layer === "building" && root.parcel_id ? ` · on parcel ${root.parcel_id}` : ""}
        </p>
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
        <dt className="text-slate-500">Ward</dt>
        <dd>{root.ward ?? "-"}</dd>
        <dt className="text-slate-500">Area</dt>
        <dd>{sqft(root.area_sqft)}</dd>
        {root.label && (
          <>
            <dt className="text-slate-500">Type</dt>
            <dd>{root.label}</dd>
          </>
        )}
        {root.land_use && (
          <>
            <dt className="text-slate-500">Use</dt>
            <dd>{root.land_use}</dd>
          </>
        )}
        {root.locality && (
          <>
            <dt className="text-slate-500">Location</dt>
            <dd>{root.locality}</dd>
          </>
        )}
        {root.road_name && (
          <>
            <dt className="text-slate-500">Road</dt>
            <dd>{root.road_name}</dd>
          </>
        )}
      </dl>
      {group.map((p) => (
        <Entry key={p.id} p={p} canAct={canAct} me={me} onChanged={onChanged} />
      ))}
      {canAct &&
        (adding ? (
          <div className="space-y-2 rounded-md border border-dashed border-slate-300 p-2.5">
            <p className="text-xs text-slate-600">A copy of this plot for one more holding on it, with its floor written on it.</p>
            <input
              value={floor}
              onChange={(e) => setFloor(e.target.value)}
              placeholder="Floor of the new holding (e.g. First Floor)"
              className={`${input} w-full`}
            />
            {!root.floor_label && (
              <input
                value={origFloor}
                onChange={(e) => setOrigFloor(e.target.value)}
                placeholder="Floor of the holding already here (optional, e.g. Ground Floor)"
                className={`${input} w-full`}
              />
            )}
            {error && <p className="text-xs text-red-700">{error}</p>}
            <div className="flex gap-2">
              <button
                className={`${btn} bg-nnm-blue text-white`}
                disabled={busy || !floor.trim()}
                onClick={async () => {
                  setBusy(true);
                  setError(null);
                  try {
                    await createFloorCopy(root.id, floor.trim(), origFloor.trim());
                    setAdding(false);
                    onChanged(`Floor copy "${floor.trim()}" made - now map it to its holding.`);
                  } catch (e) {
                    setError(errMsg(e));
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                Make copy
              </button>
              <button className={`${btn} border border-slate-300`} onClick={() => setAdding(false)}>
                Cancel
              </button>
            </div>
          </div>
        ) : (
          <button className={`${btn} border border-slate-300`} onClick={() => setAdding(true)}>
            <Copy className="h-3.5 w-3.5" /> Add a floor copy (another holding on this plot)
          </button>
        ))}
    </div>
  );
}

/** Mapping requests: the Assistant Architect approves / rejects (one or many); the ATPS sees their wards' requests. */
export function RequestsList({
  isApprover,
  me,
  wards,
  onChanged,
}: {
  isApprover: boolean;
  me: string;
  wards: string[];
  onChanged: () => void;
}) {
  const [status, setStatus] = useState("pending");
  const [ward, setWard] = useState("");
  const [list, setList] = useState<MapRequest[] | null>(null);
  const [sel, setSel] = useState<Set<number>>(new Set());
  const [remarks, setRemarks] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    setList(null);
    setSel(new Set());
    fetchRequests(status, ward)
      .then((r) => setList(r.requests))
      .catch((e) => setError(errMsg(e)));
  }, [status, ward, reload]);
  const pendingIds = (list ?? []).filter((r) => r.status === "pending").map((r) => r.id);
  async function decide(approve: boolean) {
    setBusy(true);
    setError(null);
    try {
      const r = await decideRequests([...sel], approve, remarks);
      setMsg(
        `${r.done.length} ${approve ? "approved" : "rejected"}.` +
          (r.failed.length ? ` ${r.failed.length} not done: ${r.failed.map((f) => `#${f.id} ${f.error}`).join("; ")}` : ""),
      );
      setRemarks("");
      setReload((n) => n + 1);
      onChanged();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {(
          [
            ["pending", "Waiting for approval"],
            ["approved", "Approved"],
            ["rejected", "Rejected"],
            ["withdrawn", "Withdrawn"],
          ] as const
        ).map(([s, l]) => (
          <button
            key={s}
            onClick={() => setStatus(s)}
            className={`rounded-md px-3 py-1.5 text-xs font-semibold ${status === s ? "bg-slate-800 text-white" : "border border-slate-300 bg-white text-slate-600"}`}
          >
            {l}
          </button>
        ))}
        <select
          value={ward}
          onChange={(e) => setWard(e.target.value)}
          aria-label="Ward filter"
          className="rounded-md border border-slate-300 px-2 py-1.5 text-xs"
        >
          <option value="">All wards</option>
          {wards.map((w) => (
            <option key={w} value={w}>
              Ward {w}
            </option>
          ))}
        </select>
      </div>
      {msg && <p className="rounded-md border border-green-200 bg-green-50 p-2 text-sm text-green-800">{msg}</p>}
      {error && <p className="text-sm text-red-700">{error}</p>}
      {isApprover && status === "pending" && pendingIds.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-md border border-slate-200 bg-white p-2 text-sm">
          <label className="flex items-center gap-1.5">
            <input
              type="checkbox"
              checked={sel.size === pendingIds.length}
              onChange={(e) => setSel(e.target.checked ? new Set(pendingIds) : new Set())}
            />
            Select all ({pendingIds.length})
          </label>
          <input
            value={remarks}
            onChange={(e) => setRemarks(e.target.value)}
            placeholder="Remarks (needed to reject)"
            className={`${input} min-w-60 flex-1 py-1.5`}
          />
          <button className={`${btn} bg-green-600 text-white`} disabled={busy || !sel.size} onClick={() => decide(true)}>
            <CheckCircle2 className="h-4 w-4" /> Approve {sel.size || ""}
          </button>
          <button
            className={`${btn} bg-red-600 text-white`}
            disabled={busy || !sel.size || remarks.trim().length < 3}
            onClick={() => decide(false)}
          >
            <XCircle className="h-4 w-4" /> Reject {sel.size || ""}
          </button>
        </div>
      )}
      {!list ? (
        <Loader2 className="h-5 w-5 animate-spin text-slate-400" />
      ) : list.length === 0 ? (
        <p className="rounded-xl border border-slate-200 bg-white p-6 text-center text-sm text-slate-400">Nothing here.</p>
      ) : (
        list.map((r) => {
          const wardDiff = r.holding_ward && r.ward && r.holding_ward !== r.ward;
          return (
            <div key={r.id} className="flex gap-3 rounded-xl border border-slate-200 bg-white p-3 text-sm">
              {isApprover && r.status === "pending" && (
                <input
                  type="checkbox"
                  aria-label={`Select request ${r.id}`}
                  checked={sel.has(r.id)}
                  onChange={(e) =>
                    setSel((s) => {
                      const n = new Set(s);
                      if (e.target.checked) n.add(r.id);
                      else n.delete(r.id);
                      return n;
                    })
                  }
                  className="mt-1"
                />
              )}
              <PolygonThumb rings={r.rings} />
              <div className="min-w-0 flex-1 space-y-1">
                <p>
                  <span
                    className={`mr-1.5 rounded px-1.5 py-0.5 text-xs font-semibold ${r.action === "map" ? "bg-blue-100 text-blue-800" : "bg-red-100 text-red-800"}`}
                  >
                    {r.action === "map" ? "Map" : "Remove"}
                  </span>
                  {r.layer === "parcel" ? "Parcel" : "Building"} <b className="font-mono">{r.plate_no ?? r.source_id}</b>
                  {r.floor_label ? ` (${r.floor_label})` : ""} · ward {r.ward ?? "-"} · {sqft(r.area_sqft)}
                  {r.label ? ` · ${r.label}` : ""}
                </p>
                <p>
                  {r.action === "map" ? "to" : "from"} holding <b>{r.holding_no}</b> - {r.owner_name ?? "-"} · ward {r.holding_ward ?? "-"}{" "}
                  · plot area on record {sqft(r.holding_area_sqft)}
                </p>
                {r.holding_address && <p className="text-xs text-slate-500">{r.holding_address}</p>}
                {wardDiff && (
                  <p className="flex items-center gap-1 text-xs font-semibold text-amber-700">
                    <AlertTriangle className="h-3.5 w-3.5" /> Holding ward and polygon ward differ.
                  </p>
                )}
                {r.remarks && <p className="text-xs">Remarks: {r.remarks}</p>}
                <p className="text-xs text-slate-500">
                  By {r.requested_by_name} on {dt(r.requested_at)}
                  {r.decided_by_name ? ` · ${r.status} by ${r.decided_by_name} on ${dt(r.decided_at)}` : ""}
                  {r.decision_remarks ? ` - ${r.decision_remarks}` : ""}
                </p>
                {!isApprover && r.status === "pending" && r.requested_by_username === me && (
                  <button
                    className={`${btn} border border-slate-300`}
                    onClick={async () => {
                      try {
                        await withdrawRequest(r.id);
                        setReload((n) => n + 1);
                        onChanged();
                      } catch (e) {
                        setError(errMsg(e));
                      }
                    }}
                  >
                    Withdraw
                  </button>
                )}
              </div>
            </div>
          );
        })
      )}
    </div>
  );
}

const pct = (a: number, b: number) => (b ? `${Math.round((100 * a) / b)}%` : "-");

export function ProgressTable({ rows, onWard }: { rows: WardProgress[]; onWard: (w: string) => void }) {
  const t = rows.reduce(
    (s, r) => ({
      parcels: s.parcels + r.parcels,
      parcels_unmapped: s.parcels_unmapped + r.parcels_unmapped,
      parcels_mapped: s.parcels_mapped + r.parcels_mapped,
      buildings: s.buildings + r.buildings,
      buildings_mapped: s.buildings_mapped + r.buildings_mapped,
      floor_copies: s.floor_copies + r.floor_copies,
      pending: s.pending + r.pending,
      holdings: s.holdings + r.holdings,
      holdings_mapped: s.holdings_mapped + r.holdings_mapped,
    }),
    {
      parcels: 0,
      parcels_unmapped: 0,
      parcels_mapped: 0,
      buildings: 0,
      buildings_mapped: 0,
      floor_copies: 0,
      pending: 0,
      holdings: 0,
      holdings_mapped: 0,
    },
  );
  const cell = "px-3 py-2 text-right tabular-nums";
  return (
    <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
      <table className="w-full text-sm">
        <thead className="bg-slate-50 text-xs uppercase text-slate-500">
          <tr>
            <th className="px-3 py-2 text-left">Ward</th>
            <th className="px-3 py-2 text-left">ATPS</th>
            <th className={cell}>Parcels</th>
            <th className={cell}>Not mapped</th>
            <th className={cell}>Mapped (incl. floors)</th>
            <th className={cell}>Buildings</th>
            <th className={cell}>Buildings mapped</th>
            <th className={cell}>Waiting approval</th>
            <th className={cell}>Holdings</th>
            <th className={cell}>Holdings with polygon</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.ward} className="border-t border-slate-100 hover:bg-slate-50">
              <td className="px-3 py-2">
                <button className="font-semibold text-nnm-blue underline" onClick={() => onWard(r.ward)}>
                  {r.ward}
                </button>
              </td>
              <td className="px-3 py-2">{r.atps_name ?? <span className="text-red-600">Not assigned</span>}</td>
              <td className={cell}>{r.parcels.toLocaleString("en-IN")}</td>
              <td className={cell}>{r.parcels_unmapped.toLocaleString("en-IN")}</td>
              <td className={cell}>{r.parcels_mapped.toLocaleString("en-IN")}</td>
              <td className={cell}>{r.buildings.toLocaleString("en-IN")}</td>
              <td className={cell}>{r.buildings_mapped.toLocaleString("en-IN")}</td>
              <td className={`${cell} ${r.pending ? "font-semibold text-amber-700" : ""}`}>{r.pending}</td>
              <td className={cell}>{r.holdings.toLocaleString("en-IN")}</td>
              <td className={cell}>
                {r.holdings_mapped.toLocaleString("en-IN")} ({pct(r.holdings_mapped, r.holdings)})
              </td>
            </tr>
          ))}
          <tr className="border-t-2 border-slate-300 font-semibold">
            <td className="px-3 py-2" colSpan={2}>
              Total
            </td>
            <td className={cell}>{t.parcels.toLocaleString("en-IN")}</td>
            <td className={cell}>{t.parcels_unmapped.toLocaleString("en-IN")}</td>
            <td className={cell}>{t.parcels_mapped.toLocaleString("en-IN")}</td>
            <td className={cell}>{t.buildings.toLocaleString("en-IN")}</td>
            <td className={cell}>{t.buildings_mapped.toLocaleString("en-IN")}</td>
            <td className={cell}>{t.pending}</td>
            <td className={cell}>{t.holdings.toLocaleString("en-IN")}</td>
            <td className={cell}>
              {t.holdings_mapped.toLocaleString("en-IN")} ({pct(t.holdings_mapped, t.holdings)})
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}

/** Commissioner: which wards each ATPS maps (one ATPS per ward). */
export function AtpsWardsEditor({ canEdit }: { canEdit: boolean }) {
  const [list, setList] = useState<{ username: string; displayName: string; wards: string[] }[] | null>(null);
  const [edit, setEdit] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Refresh from the server; a row keeps what is typed in it unless its saved wards changed (it was saved, or lost a ward).
  const load = () =>
    fetchAtps()
      .then((r) => {
        setList((old) => {
          const before = new Map((old ?? []).map((a) => [a.username, a.wards.join(", ")]));
          setEdit((prev) =>
            Object.fromEntries(
              r.atps.map((a) => {
                const now = a.wards.join(", ");
                return [a.username, prev[a.username] === undefined || before.get(a.username) !== now ? now : prev[a.username]!];
              }),
            ),
          );
          return r.atps;
        });
      })
      .catch((e) => setError(errMsg(e)));
  useEffect(() => {
    load();
  }, []);
  if (error) return <p className="text-sm text-red-700">{error}</p>;
  if (!list) return <Loader2 className="h-5 w-5 animate-spin text-slate-400" />;
  if (!list.length)
    return <p className="text-sm text-slate-500">No active ATPS login. Create one with the role assistant_town_planning_supervisor.</p>;
  return (
    <div className="space-y-2">
      {msg && <p className="rounded-md border border-green-200 bg-green-50 p-2 text-sm text-green-800">{msg}</p>}
      {list.map((a) => (
        <div key={a.username} className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-white p-3 text-sm">
          <span className="w-48 font-semibold">{a.displayName}</span>
          {canEdit ? (
            <>
              <input
                value={edit[a.username] ?? ""}
                onChange={(e) => setEdit((s) => ({ ...s, [a.username]: e.target.value }))}
                placeholder="Wards, e.g. 1, 2, 3"
                aria-label={`Wards of ${a.displayName}`}
                className={`${input} min-w-60 flex-1`}
              />
              <button
                className={`${btn} bg-nnm-blue text-white`}
                onClick={async () => {
                  setError(null);
                  try {
                    const r = await setAtpsWards(
                      a.username,
                      (edit[a.username] ?? "")
                        .split(/[,\s]+/)
                        .map((w) => w.trim())
                        .filter(Boolean),
                    );
                    setMsg(
                      `${a.displayName}: wards ${r.wards.join(", ") || "none"}.` +
                        (r.movedFrom.length ? ` Moved from: ${r.movedFrom.map((m) => `${m.ward} (${m.from})`).join(", ")}.` : ""),
                    );
                    load();
                  } catch (e) {
                    setError(errMsg(e));
                  }
                }}
              >
                Save
              </button>
            </>
          ) : (
            <span>{a.wards.join(", ") || "No wards"}</span>
          )}
        </div>
      ))}
    </div>
  );
}
