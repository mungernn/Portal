"use client";

import { useEffect, useMemo } from "react";
import { MapContainer, Polygon, TileLayer, Tooltip, useMap } from "react-leaflet";
import "leaflet/dist/leaflet.css";
import L from "leaflet";
import type { GisPolygon, Layer } from "@/lib/gis-mapping-api";
import { ringsToPolygons } from "@/lib/shapefile-reader";

export type PolyState = "mapped" | "partly" | "pending" | "none";

const FILL: Record<PolyState, string> = { mapped: "#16a34a", partly: "#65a30d", pending: "#f59e0b", none: "#94a3b8" };

function FitTo({ bounds, fitKey }: { bounds: L.LatLngBounds | null; fitKey: string }) {
  const map = useMap();
  useEffect(() => {
    if (bounds && bounds.isValid()) map.fitBounds(bounds, { padding: [20, 20] });
    // fit once per ward / search, not on every re-render
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitKey]);
  return null;
}

function FlyTo({ target }: { target: GisPolygon | null }) {
  const map = useMap();
  useEffect(() => {
    if (!target) return;
    const b = L.latLngBounds(target.rings.flat().map(([a, c]) => [a, c] as [number, number]));
    if (b.isValid() && (map.getZoom() < 17 || !map.getBounds().contains(b))) map.flyToBounds(b, { maxZoom: 19, duration: 0.6 });
  }, [target, map]);
  return null;
}

/**
 * One ward's base map: parcels and building footprints, coloured by mapping state (green mapped, amber waiting for the
 * Assistant Architect, grey not mapped). Only the layer being mapped responds to clicks; the other is drawn faintly.
 */
export function GisWardMap({
  polygons,
  states,
  mode,
  selectedId,
  onSelect,
  satellite,
  fitKey,
}: {
  polygons: GisPolygon[];
  states: Map<number, PolyState>;
  mode: Layer;
  selectedId: number | null;
  onSelect: (id: number) => void;
  satellite: boolean;
  fitKey: string;
}) {
  const renderer = useMemo(() => L.canvas({ padding: 0.5, tolerance: 3 }), []);
  const shapes = useMemo(() => polygons.map((p) => ({ p, latlngs: ringsToPolygons(p.rings) })), [polygons]);
  const bounds = useMemo(() => {
    const pts = polygons.flatMap((p) => p.rings.flat());
    return pts.length ? L.latLngBounds(pts.map(([a, b]) => [a, b] as [number, number])) : null;
  }, [polygons]);
  const selected = polygons.find((p) => p.id === selectedId) ?? null;
  // Draw the inactive layer first so the active one is on top and gets the clicks.
  const ordered = [...shapes.filter((s) => s.p.layer !== mode), ...shapes.filter((s) => s.p.layer === mode)];

  return (
    <div className="overflow-hidden rounded-lg border border-slate-300" style={{ height: 620 }}>
      <MapContainer center={[25.3746, 86.4735]} zoom={15} maxZoom={21} preferCanvas style={{ height: "100%", width: "100%" }}>
        {satellite ? (
          <TileLayer
            attribution="Imagery &copy; Esri"
            url="https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"
            maxZoom={21}
            maxNativeZoom={19}
          />
        ) : (
          <TileLayer
            attribution="&copy; OpenStreetMap contributors"
            url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
            maxZoom={21}
            maxNativeZoom={19}
          />
        )}
        <FitTo bounds={bounds} fitKey={fitKey} />
        <FlyTo target={selected} />
        {ordered.map(({ p, latlngs }) => {
          const active = p.layer === mode;
          const st = states.get(p.id) ?? "none";
          const isSel = p.id === selectedId;
          return (
            <Polygon
              key={`${p.id}-${active ? "a" : "i"}-${st}-${isSel ? 1 : 0}`}
              positions={latlngs}
              renderer={renderer}
              interactive={active}
              pathOptions={
                active
                  ? {
                      color: isSel ? "#1d4ed8" : p.layer === "building" ? "#334155" : "#475569",
                      weight: isSel ? 3 : 1,
                      fillColor: FILL[st],
                      fillOpacity: isSel ? 0.55 : st === "none" ? 0.15 : 0.45,
                    }
                  : {
                      color: p.layer === "building" ? "#0f172a" : "#64748b",
                      weight: 0.6,
                      fillOpacity: 0,
                      dashArray: p.layer === "parcel" ? "3 3" : undefined,
                    }
              }
              eventHandlers={active ? { click: () => onSelect(p.id) } : undefined}
            >
              {active && (
                <Tooltip sticky>
                  {p.plate_no ?? p.source_id}
                  {p.mapped_holding ? ` - ${p.mapped_holding}` : ""}
                </Tooltip>
              )}
            </Polygon>
          );
        })}
      </MapContainer>
    </div>
  );
}
