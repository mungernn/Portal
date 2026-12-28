"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import dynamic from "next/dynamic";
import { Loader2, Search } from "lucide-react";
import { AdminHeader } from "@/components/admin-header";
import { useAdminGuard } from "@/lib/use-admin-guard";
import { AtpsWardsEditor, PolygonPanel, ProgressTable, RequestsList } from "@/components/gis/gis-panels";
import { fetchMyWards, fetchWardPolygons, searchPolygons, type GisPolygon, type Layer, type WardProgress } from "@/lib/gis-mapping-api";
import type { PolyState } from "@/components/gis/gis-ward-map";

const GisWardMap = dynamic(() => import("@/components/gis/gis-ward-map").then((m) => m.GisWardMap), { ssr: false });
const GisUpload = dynamic(() => import("@/components/gis/gis-upload").then((m) => m.GisUpload), { ssr: false });

const ATPS = "assistant_town_planning_supervisor";
const ROLES = [ATPS, "assistant_architect", "commissioner", "deputy_commissioner", "city_manager"];
type Tab = "map" | "requests" | "progress" | "upload" | "atps";

const LEGEND: [string, string][] = [
  ["#94a3b8", "Not mapped"],
  ["#f59e0b", "Waiting for approval"],
  ["#65a30d", "Partly mapped (some floors)"],
  ["#16a34a", "Mapped"],
];

export default function GisMappingPage() {
  const admin = useAdminGuard();
  const [tab, setTab] = useState<Tab>("map");
  const [wards, setWards] = useState<string[] | null>(null);
  const [progress, setProgress] = useState<WardProgress[]>([]);
  const [pending, setPending] = useState(0);
  const [ward, setWard] = useState("");
  const [polygons, setPolygons] = useState<GisPolygon[] | null>(null);
  const [mode, setMode] = useState<Layer>("parcel");
  const [satellite, setSatellite] = useState(false);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [q, setQ] = useState("");
  const [results, setResults] = useState<GisPolygon[] | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fitKey, setFitKey] = useState("");

  const loadWards = useCallback(() => {
    fetchMyWards()
      .then((r) => {
        setWards(r.wards);
        setProgress(r.progress);
        setPending(r.pending);
        setWard((w) => w || r.wards[0] || "");
      })
      .catch((e) => setError(e instanceof Error ? e.message : "Could not load."));
  }, []);
  const loadWard = useCallback((w: string, refit: boolean) => {
    if (!w) return;
    if (refit) setPolygons(null);
    fetchWardPolygons(w)
      .then((r) => {
        setPolygons(r.polygons);
        if (refit) setFitKey(`${w}-${Date.now()}`);
      })
      .catch((e) => setError(e instanceof Error ? e.message : "Could not load the ward."));
  }, []);

  useEffect(() => {
    if (admin && ROLES.includes(admin.role)) loadWards();
  }, [admin, loadWards]);
  useEffect(() => {
    loadWard(ward, true);
  }, [ward, loadWard]);

  const { originals, groups, states } = useMemo(() => {
    const all = polygons ?? [];
    const originals = all.filter((p) => p.copy_of === null);
    const groups = new Map<number, GisPolygon[]>(originals.map((p) => [p.id, [p]]));
    for (const p of all) if (p.copy_of !== null) groups.get(p.copy_of)?.push(p);
    const states = new Map<number, PolyState>();
    for (const [id, g] of groups) {
      const mapped = g.filter((x) => x.mapped_holding).length;
      states.set(id, g.some((x) => x.pending_id) ? "pending" : mapped === g.length ? "mapped" : mapped ? "partly" : "none");
    }
    return { originals, groups, states };
  }, [polygons]);

  if (!admin) return null;
  if (!ROLES.includes(admin.role))
    return (
      <div className="min-h-screen bg-slate-50">
        <AdminHeader admin={admin} />
        <p className="mx-auto max-w-4xl px-4 py-10 text-slate-600">This page is not available for your login.</p>
      </div>
    );

  const isAtps = admin.role === ATPS;
  const isApprover = admin.role === "assistant_architect";
  const canUpload = admin.role === "commissioner" || isApprover;
  const group = selectedId !== null ? groups.get(selectedId) : undefined;
  const counts = originals
    .filter((p) => p.layer === mode)
    .reduce((m, p) => m.set(states.get(p.id)!, (m.get(states.get(p.id)!) ?? 0) + 1), new Map<PolyState, number>());
  const tabs: [Tab, string][] = [
    ["map", "Map"],
    ["requests", isApprover ? `Approvals${pending ? ` (${pending})` : ""}` : "Requests"],
    ["progress", "Ward-wise progress"],
    ...(canUpload ? ([["upload", "Upload base map"]] as [Tab, string][]) : []),
    ...(canUpload ? ([["atps", "ATPS wards"]] as [Tab, string][]) : []),
  ];

  const changed = (msg: string) => {
    setNotice(msg);
    loadWard(ward, false);
    loadWards();
  };

  return (
    <div className="min-h-screen bg-slate-50">
      <AdminHeader admin={admin} />
      <main className="mx-auto max-w-7xl space-y-4 px-4 py-6">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">GIS Holding Mapping</h1>
          <p className="mt-1 text-sm text-slate-600">
            Parcels and buildings of the city base map, mapped to holding numbers by the ward&apos;s ATPS and approved by the Assistant
            Architect.
          </p>
        </div>
        <div className="flex flex-wrap gap-2 border-b border-slate-200">
          {tabs.map(([t, l]) => (
            <button
              key={t}
              onClick={() => setTab(t)}
              className={`-mb-px border-b-2 px-3 py-2 text-sm font-semibold ${tab === t ? "border-nnm-blue text-nnm-blue" : "border-transparent text-slate-500"}`}
            >
              {l}
            </button>
          ))}
        </div>
        {error && <p className="text-sm text-red-700">{error}</p>}

        {tab === "map" &&
          (!wards ? (
            <Loader2 className="h-5 w-5 animate-spin text-slate-400" />
          ) : !wards.length ? (
            <p className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-500">
              {isAtps
                ? "No ward with base map polygons is assigned to you yet. The Municipal Commissioner assigns ATPS wards."
                : "The base map has not been uploaded yet."}
            </p>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <select
                  value={ward}
                  onChange={(e) => {
                    setWard(e.target.value);
                    setSelectedId(null);
                  }}
                  aria-label="Ward"
                  className="rounded-md border border-slate-300 px-2 py-1.5"
                >
                  {wards.map((w) => (
                    <option key={w} value={w}>
                      Ward {w}
                    </option>
                  ))}
                </select>
                <div className="flex overflow-hidden rounded-md border border-slate-300">
                  {(["parcel", "building"] as const).map((m) => (
                    <button
                      key={m}
                      onClick={() => {
                        setMode(m);
                        setSelectedId(null);
                      }}
                      className={`px-3 py-1.5 ${mode === m ? "bg-slate-800 text-white" : "bg-white"}`}
                    >
                      {m === "parcel" ? "Parcels" : "Buildings"}
                    </button>
                  ))}
                </div>
                <label className="flex items-center gap-1.5">
                  <input type="checkbox" checked={satellite} onChange={(e) => setSatellite(e.target.checked)} /> Satellite
                </label>
                <form
                  className="ml-auto flex gap-1.5"
                  onSubmit={async (e) => {
                    e.preventDefault();
                    setError(null);
                    try {
                      setResults((await searchPolygons(q)).polygons);
                    } catch (err) {
                      setError(err instanceof Error ? err.message : "Search failed.");
                    }
                  }}
                >
                  <input
                    value={q}
                    onChange={(e) => setQ(e.target.value)}
                    placeholder="Holding no / plate no / parcel ID"
                    aria-label="Search polygons"
                    className="w-64 rounded-md border border-slate-300 px-2 py-1.5"
                  />
                  <button className="rounded-md border border-slate-300 bg-white px-2.5" aria-label="Search">
                    <Search className="h-4 w-4" />
                  </button>
                </form>
              </div>
              {results && (
                <div className="rounded-md border border-slate-200 bg-white p-2 text-sm">
                  {results.length === 0 ? (
                    <span className="text-slate-500">Nothing found{isAtps ? " in your wards" : ""}.</span>
                  ) : (
                    <div className="flex flex-wrap gap-2">
                      {results.map((r) => (
                        <button
                          key={r.id}
                          className="rounded border border-slate-300 px-2 py-1 hover:bg-slate-50"
                          onClick={() => {
                            setMode(r.layer);
                            if (r.ward && r.ward !== ward) setWard(r.ward);
                            setSelectedId(r.copy_of ?? r.id);
                            setResults(null);
                          }}
                        >
                          Ward {r.ward} · {r.layer} {r.plate_no ?? r.source_id}
                          {r.floor_label ? ` (${r.floor_label})` : ""}
                          {r.mapped_holding ? ` - ${r.mapped_holding}` : ""}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
              {notice && <p className="rounded-md border border-green-200 bg-green-50 p-2 text-sm text-green-800">{notice}</p>}
              <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600">
                {LEGEND.map(([c, l]) => (
                  <span key={l} className="flex items-center gap-1">
                    <span className="inline-block h-3 w-3 rounded-sm" style={{ background: c }} /> {l}
                  </span>
                ))}
                <span className="ml-auto">
                  {mode === "parcel" ? "Parcels" : "Buildings"} in ward {ward}:{" "}
                  {originals.filter((p) => p.layer === mode).length.toLocaleString("en-IN")} · mapped{" "}
                  {(counts.get("mapped") ?? 0) + (counts.get("partly") ?? 0)} · waiting {counts.get("pending") ?? 0} · not mapped{" "}
                  {counts.get("none") ?? 0}
                </span>
              </div>
              <div className="grid gap-3 lg:grid-cols-[1fr_340px]">
                {polygons ? (
                  <GisWardMap
                    polygons={originals}
                    states={states}
                    mode={mode}
                    selectedId={selectedId}
                    onSelect={(id) => {
                      setSelectedId(id);
                      setNotice(null);
                    }}
                    satellite={satellite}
                    fitKey={fitKey}
                  />
                ) : (
                  <div className="flex h-[620px] items-center justify-center rounded-lg border border-slate-200 bg-white">
                    <Loader2 className="h-6 w-6 animate-spin text-slate-400" />
                  </div>
                )}
                <div>
                  {group ? (
                    <PolygonPanel group={group} canAct={isAtps} me={admin.username} onChanged={changed} />
                  ) : (
                    <p className="rounded-xl border border-dashed border-slate-300 bg-white p-4 text-sm text-slate-500">
                      Click a {mode === "parcel" ? "parcel" : "building"} on the map
                      {isAtps ? " to map it to a holding" : " to see its mapping"}.
                    </p>
                  )}
                </div>
              </div>
            </>
          ))}

        {tab === "requests" && <RequestsList isApprover={isApprover} me={admin.username} wards={wards ?? []} onChanged={loadWards} />}
        {tab === "progress" && (
          <ProgressTable
            rows={progress}
            onWard={(w) => {
              setWard(w);
              setSelectedId(null);
              setTab("map");
            }}
          />
        )}
        {tab === "upload" && canUpload && <GisUpload />}
        {tab === "atps" && canUpload && <AtpsWardsEditor canEdit={admin.role === "commissioner"} />}
      </main>
    </div>
  );
}
