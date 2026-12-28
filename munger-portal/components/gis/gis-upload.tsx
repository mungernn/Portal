"use client";

import { useEffect, useState } from "react";
import { CheckCircle2, Loader2, Upload } from "lucide-react";
import {
  finishImport,
  fetchImports,
  sendImportBatch,
  startImport,
  type FeatureOut,
  type GisImport,
  type Layer,
} from "@/lib/gis-mapping-api";
import {
  parseDbf,
  parseShpPolygons,
  planarAreaM2,
  readPrj,
  readZip,
  utmToLatLng,
  type DbfValue,
  type ZipEntry,
} from "@/lib/shapefile-reader";

const BATCH = 2000;
// Keep each request under ~900 KB so a web server with the default 1 MB body limit passes it.
const BATCH_BYTES = 900_000;
const SQFT_PER_M2 = 10.7639;
const base = (n: string) =>
  n
    .split("/")
    .pop()!
    .replace(/\.[^.]+$/, "");
const ext = (n: string) => (n.split(".").pop() ?? "").toLowerCase();
const str = (v: DbfValue | undefined) => (v === null || v === undefined ? null : String(v));
const dt = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }) : "-";

/** Field names of the city base map (AMRUT GIS). Other files still upload; only these drive the details shown. */
function toFeature(
  layer: Layer,
  row: Record<string, DbfValue>,
  rings: [number, number][][],
  latlng: [number, number][][],
  idx: number,
): FeatureOut {
  const attrs: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) if (!/^shape_(leng|area)$/i.test(k) && v !== null) attrs[k] = v;
  const area = Math.round(planarAreaM2(rings) * SQFT_PER_M2 * 100) / 100;
  if (layer === "parcel") {
    const id = str(row.PCL_ID) ?? `PARCEL-${idx + 1}`;
    return {
      sourceId: id,
      parcelId: id,
      ward: str(row.WARD_NO) ?? str(row.WRD_NO),
      roadName: str(row.RD_NAME),
      locality: str(row.PCL_LOC),
      landUse: str(row.LUSE_DET),
      label: str(row.LABEL),
      plateNo: str(row.NOPLATE),
      areaSqft: typeof row.PCL_AREA === "number" ? row.PCL_AREA : area,
      attrs,
      rings: latlng,
    };
  }
  return {
    sourceId: str(row.BLD_ID) ?? `BUILDING-${idx + 1}`,
    parcelId: str(row.PCL_ID),
    ward: str(row.WARD_NO) ?? str(row.WRD_NO),
    roadName: str(row.ROAD_NAME) ?? str(row.RD_NAME),
    landUse: str(row.LU_CODE) ? `Land use code ${str(row.LU_CODE)}` : null,
    label: str(row.CON_TYPE) ? `Construction type ${str(row.CON_TYPE)}` : null,
    areaSqft: area,
    attrs,
    rings: latlng,
  };
}

interface LayerChoice {
  name: string;
  shp: ZipEntry;
  dbf: ZipEntry | undefined;
  prj: ZipEntry | undefined;
  cpg: ZipEntry | undefined;
  as: Layer | "";
}

/** Upload the city GIS base map: the shapefile zip is read here in the browser and sent in batches. */
export function GisUpload() {
  const [file, setFile] = useState<File | null>(null);
  const [layers, setLayers] = useState<LayerChoice[] | null>(null);
  const [progress, setProgress] = useState<{ layer: string; done: number; total: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string[]>([]);
  const [history, setHistory] = useState<GisImport[]>([]);

  const loadHistory = () =>
    fetchImports()
      .then((r) => setHistory(r.imports))
      .catch(() => undefined);
  useEffect(() => {
    loadHistory();
  }, []);

  async function pick(f: File | null) {
    setFile(f);
    setLayers(null);
    setError(null);
    setDone([]);
    if (!f) return;
    try {
      const entries = await readZip(f);
      const find = (b: string, e: string) => entries.find((x) => base(x.name) === b && ext(x.name) === e);
      const shps = entries.filter((x) => ext(x.name) === "shp");
      if (!shps.length) throw new Error("No .shp file found in this zip.");
      setLayers(
        shps
          .map((s) => {
            const b = base(s.name);
            const as: Layer | "" = /^parcels?$/i.test(b) ? "parcel" : /^buildings?$/i.test(b) ? "building" : "";
            return { name: b, shp: s, dbf: find(b, "dbf"), prj: find(b, "prj"), cpg: find(b, "cpg"), as };
          })
          .sort((a, b) => (a.as ? 0 : 1) - (b.as ? 0 : 1) || a.name.localeCompare(b.name)),
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not read the zip.");
    }
  }

  async function upload() {
    if (!file || !layers) return;
    setBusy(true);
    setError(null);
    setDone([]);
    try {
      for (const l of layers.filter((x) => x.as)) {
        if (!l.dbf || !l.prj) throw new Error(`${l.name}: the .dbf and .prj files must be in the zip with the .shp.`);
        setProgress({ layer: l.name, done: 0, total: 0 });
        const shapes = parseShpPolygons(await l.shp.read());
        const enc = l.cpg ? new TextDecoder().decode(await l.cpg.read()).trim() : "utf-8";
        const rows = parseDbf(await l.dbf.read(), /^utf[-_]?8$/i.test(enc) ? "utf-8" : enc || "utf-8");
        const proj = readPrj(new TextDecoder().decode(await l.prj.read()));
        if (rows.length !== shapes.length)
          throw new Error(`${l.name}: ${shapes.length} shapes but ${rows.length} attribute rows - the files do not match.`);
        const total = shapes.filter((s) => s.length).length;
        const { importId } = await startImport(l.as as Layer, `${file.name} / ${l.name}`, total);
        let batch: FeatureOut[] = [];
        let bytes = 0;
        let sent = 0;
        const flush = async () => {
          if (!batch.length) return;
          await sendImportBatch(importId, batch, (secs) =>
            setProgress({ layer: `${l.name} - server busy, waiting ${secs} s`, done: sent, total }),
          );
          sent += batch.length;
          batch = [];
          bytes = 0;
          setProgress({ layer: l.name, done: sent, total });
        };
        for (let i = 0; i < shapes.length; i++) {
          const rings = shapes[i]!;
          if (!rings.length) continue;
          const latlng = rings.map((r) =>
            r.map(([x, y]) => (proj.kind === "utm" ? utmToLatLng(x, y, proj.zone, proj.north) : ([y, x] as [number, number]))),
          );
          const f = toFeature(l.as as Layer, rows[i]!, rings, latlng, i);
          const size = JSON.stringify(f).length;
          if (batch.length && (batch.length >= BATCH || bytes + size > BATCH_BYTES)) await flush();
          batch.push(f);
          bytes += size;
        }
        await flush();
        const fin = await finishImport(importId);
        setDone((d) => [
          ...d,
          `${l.name}: ${fin.received.toLocaleString("en-IN")} polygons - ${fin.added.toLocaleString("en-IN")} new, ${fin.updated.toLocaleString("en-IN")} updated`,
        ]);
      }
      setProgress(null);
      loadHistory();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Upload failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 text-sm">
        <p className="text-slate-600">
          Choose the base map zip (the SHAPE folder zipped, with .shp, .dbf, .prj of each layer). It is read on this computer and only the
          parcel and building polygons are sent. Uploading the same map again updates polygons in place - mappings already made stay.
        </p>
        <input
          type="file"
          accept=".zip"
          disabled={busy}
          onChange={(e) => pick(e.target.files?.[0] ?? null)}
          aria-label="Base map zip file"
        />
        {layers && (
          <>
            <table className="w-full max-w-xl text-left">
              <thead className="text-xs uppercase text-slate-500">
                <tr>
                  <th className="py-1">Layer in the zip</th>
                  <th className="py-1">Upload as</th>
                </tr>
              </thead>
              <tbody>
                {layers.map((l, i) => (
                  <tr key={l.name} className="border-t border-slate-100">
                    <td className="py-1.5 font-mono">{l.name}</td>
                    <td className="py-1.5">
                      <select
                        value={l.as}
                        disabled={busy}
                        aria-label={`Upload ${l.name} as`}
                        onChange={(e) => setLayers((ls) => ls!.map((x, k) => (k === i ? { ...x, as: e.target.value as Layer | "" } : x)))}
                        className="rounded border border-slate-300 px-2 py-1"
                      >
                        <option value="">Do not upload</option>
                        <option value="parcel">Parcels (plots)</option>
                        <option value="building">Buildings (footprints)</option>
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <button
              onClick={upload}
              disabled={busy || !layers.some((l) => l.as)}
              className="inline-flex items-center gap-1.5 rounded-md bg-nnm-blue px-4 py-2 font-semibold text-white disabled:opacity-50"
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />} Upload selected layers
            </button>
          </>
        )}
        {progress && (
          <div>
            <p>
              {progress.layer}: {progress.done.toLocaleString("en-IN")} /{" "}
              {progress.total ? progress.total.toLocaleString("en-IN") : "reading…"}
            </p>
            <div className="mt-1 h-2 max-w-xl overflow-hidden rounded bg-slate-200">
              <div className="h-full bg-nnm-blue" style={{ width: `${progress.total ? (100 * progress.done) / progress.total : 2}%` }} />
            </div>
          </div>
        )}
        {done.map((d) => (
          <p key={d} className="flex items-center gap-1.5 text-green-700">
            <CheckCircle2 className="h-4 w-4" /> {d}
          </p>
        ))}
        {error && (
          <p role="alert" className="text-red-700">
            {error}
          </p>
        )}
      </div>
      {history.length > 0 && (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-xs uppercase text-slate-500">
              <tr>
                <th className="px-3 py-2">File / layer</th>
                <th className="px-3 py-2">As</th>
                <th className="px-3 py-2">Polygons</th>
                <th className="px-3 py-2">By</th>
                <th className="px-3 py-2">When</th>
              </tr>
            </thead>
            <tbody>
              {history.map((h) => (
                <tr key={h.id} className="border-t border-slate-100">
                  <td className="px-3 py-2">{h.file_name}</td>
                  <td className="px-3 py-2">{h.layer === "parcel" ? "Parcels" : "Buildings"}</td>
                  <td className="px-3 py-2">
                    {h.received.toLocaleString("en-IN")} / {h.total_features.toLocaleString("en-IN")} ({h.added} new, {h.updated} updated)
                    {h.status !== "complete" && (
                      <span className="ml-1 text-amber-700">
                        - {h.status === "running" ? "in progress" : "stopped midway, uploaded again later"}
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2">{h.started_by_name}</td>
                  <td className="px-3 py-2">{dt(h.finished_at ?? h.started_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
