"use client";

import { useMemo, useState } from "react";
import { Camera, CheckCircle2, Loader2, MapPin, Send, X } from "lucide-react";
import { PhotoSourceButtons, PickedFilePreview } from "@/components/admin/photo-source-buttons";
import { fileToBase64 } from "@/components/admin/discrepancy-capture-section";
import { shrinkPhotoFile } from "@/lib/upload-limits";
import { forwardSurveyToOperator } from "@/lib/survey-capture-api";

type Gps = { lat: number; lng: number; accuracy: number | null };

function readGps(): Promise<Gps> {
  return new Promise((resolve, reject) => {
    if (typeof navigator === "undefined" || !navigator.geolocation) return reject(new Error("This device cannot give a GPS location."));
    navigator.geolocation.getCurrentPosition(
      (p) =>
        resolve({
          lat: p.coords.latitude,
          lng: p.coords.longitude,
          accuracy: Number.isFinite(p.coords.accuracy) ? Math.round(p.coords.accuracy) : null,
        }),
      (e) =>
        reject(
          new Error(
            e.code === 1
              ? "Allow location access for this site, then try again."
              : "Could not get the GPS location - try again in the open.",
          ),
        ),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 },
    );
  });
}

/**
 * A surveyed holding's GPS location and photo, forwarded to the counter operator, who enters the full details from the
 * survey form (Tax Daroga -> City Manager -> DMC). The surveyor may instead enter everything himself (the full form).
 */
export function ForwardToOperatorButton({
  target,
  label,
  onDone,
  compact = false,
}: {
  target: { holdingNo: string } | { migRecordId: number };
  label: string;
  onDone: (holdingNo: string) => void;
  compact?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [gps, setGps] = useState<Gps | null>(null);
  const [gpsBusy, setGpsBusy] = useState(false);
  const [photo, setPhoto] = useState<File | null>(null);
  const [remarks, setRemarks] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const photoUrl = useMemo(() => (photo ? URL.createObjectURL(photo) : null), [photo]);

  async function send() {
    if (!gps || !photo) return;
    setBusy(true);
    setError(null);
    try {
      const r = await forwardSurveyToOperator({
        ...("holdingNo" in target ? { holdingNo: target.holdingNo } : { migRecordId: target.migRecordId }),
        gpsLat: gps.lat,
        gpsLng: gps.lng,
        gpsAccuracy: gps.accuracy,
        photoBase64Data: await fileToBase64(photo),
        photoMimeType: photo.type || "image/jpeg",
        remarks: remarks.trim() || null,
      });
      setOpen(false);
      onDone(r.holdingNo);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not forward it.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setOpen(true);
          setError(null);
        }}
        className={`inline-flex items-center gap-1 rounded-md border border-nnm-blue bg-white font-semibold text-nnm-blue hover:bg-blue-50 ${compact ? "px-2.5 py-1 text-xs" : "px-3 py-1.5 text-xs"}`}
      >
        <Send className="h-3.5 w-3.5" /> GPS + photo to operator
      </button>
      {open && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Forward to the operator"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
        >
          <div className="w-full max-w-md space-y-4 rounded-xl bg-white p-5 shadow-xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-slate-900">Forward to the counter operator</h2>
                <p className="text-xs text-slate-500">{label}</p>
              </div>
              <button onClick={() => setOpen(false)} aria-label="Close" className="text-slate-400 hover:text-slate-600">
                <X className="h-5 w-5" />
              </button>
            </div>
            <p className="text-xs text-slate-600">
              Take the GPS location and a photo standing at the holding. The operator enters every detail from your filled survey form -
              hand the form over at the office. If you prefer, enter the full details yourself instead.
            </p>
            <div className="space-y-1">
              <p className="text-sm font-semibold text-slate-800">1. GPS location</p>
              {gps ? (
                <p className="flex items-center gap-1.5 text-sm text-green-800">
                  <CheckCircle2 className="h-4 w-4" /> {gps.lat.toFixed(6)}, {gps.lng.toFixed(6)}
                  {gps.accuracy != null && <span className="text-xs text-slate-500">(±{gps.accuracy} m)</span>}
                </p>
              ) : null}
              <button
                type="button"
                disabled={gpsBusy}
                onClick={async () => {
                  setGpsBusy(true);
                  setError(null);
                  try {
                    setGps(await readGps());
                  } catch (e) {
                    setError(e instanceof Error ? e.message : "Could not get the GPS location.");
                  } finally {
                    setGpsBusy(false);
                  }
                }}
                className="inline-flex items-center gap-1.5 rounded-md bg-nnm-blue px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
              >
                {gpsBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <MapPin className="h-3.5 w-3.5" />}{" "}
                {gps ? "Take again" : "Get GPS location"}
              </button>
            </div>
            <div className="space-y-1">
              <p className="text-sm font-semibold text-slate-800">2. Photo of the holding</p>
              <div className="flex items-center gap-3">
                {photo && photoUrl ? (
                  <PickedFilePreview file={photo} url={photoUrl} label="Holding photo" className="h-20 w-20" />
                ) : (
                  <span className="flex h-12 w-12 items-center justify-center rounded-full bg-slate-100 text-slate-400">
                    <Camera className="h-6 w-6" />
                  </span>
                )}
                <PhotoSourceButtons
                  idBase={`fwd-photo-${"holdingNo" in target ? target.holdingNo : target.migRecordId}`}
                  hasFile={!!photo}
                  onFile={async (files) => {
                    const f = files?.[0];
                    setError(null);
                    try {
                      setPhoto(f ? await shrinkPhotoFile(f) : null);
                    } catch (e) {
                      setError(e instanceof Error ? e.message : "Could not use that photo.");
                    }
                  }}
                />
              </div>
            </div>
            <textarea
              value={remarks}
              onChange={(e) => setRemarks(e.target.value)}
              rows={2}
              placeholder="Remarks for the operator (optional)"
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
            />
            {error && (
              <p role="alert" className="text-sm text-red-700">
                {error}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <button onClick={() => setOpen(false)} className="rounded-md border border-slate-300 px-4 py-2 text-sm">
                Cancel
              </button>
              <button
                onClick={send}
                disabled={busy || !gps || !photo}
                className="inline-flex items-center gap-1.5 rounded-md bg-green-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
              >
                {busy && <Loader2 className="h-4 w-4 animate-spin" />} Forward to operator
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
