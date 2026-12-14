"use client";

import { useState } from "react";
import { Loader2 } from "lucide-react";
import { reportMigRecordAlreadyRegistered, reportSurveyAlreadyRegistered } from "@/lib/survey-field-api";

export type AlreadyRegisteredTarget = { kind: "mig"; recordId: number } | { kind: "survey"; holdingNo: string };

/** Shown instead of the survey actions while a report waits with the Tax Daroga. */
export function AlreadyRegisteredPending({ holdingNo }: { holdingNo: string }) {
  return (
    <span className="rounded-full bg-purple-100 px-2 py-0.5 text-xs font-semibold text-purple-800">
      Reported already registered ({holdingNo}) - with Tax Daroga
    </span>
  );
}

/**
 * "Already registered": the property surveyed is already a registered holding. The holding number is required; the
 * report goes to the Tax Daroga for final approval.
 */
export function AlreadyRegisteredButton({
  target,
  onReported,
}: {
  target: AlreadyRegisteredTarget;
  onReported: (holdingNo: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [holdingNo, setHoldingNo] = useState("");
  const [remarks, setRemarks] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    if (!holdingNo.trim()) {
      setError("Enter the holding number under which it is already registered.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const r =
        target.kind === "mig"
          ? await reportMigRecordAlreadyRegistered(target.recordId, holdingNo.trim(), remarks.trim())
          : await reportSurveyAlreadyRegistered(target.holdingNo, holdingNo.trim(), remarks.trim());
      setOpen(false);
      onReported(r.existingHoldingNo);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not send.");
    } finally {
      setBusy(false);
    }
  }

  if (!open)
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="rounded-md border border-purple-400 px-3 py-1.5 text-xs font-semibold text-purple-800 hover:bg-purple-50"
      >
        Already registered
      </button>
    );

  return (
    <div className="mt-2 w-full max-w-md rounded-lg border border-purple-200 bg-purple-50 p-3 text-left">
      <p className="mb-2 text-xs text-purple-900">
        The property is already a registered holding. It goes to the Tax Daroga for final approval.
      </p>
      <label className="mb-2 block text-xs font-medium text-slate-700">
        Existing holding number *
        <input
          value={holdingNo}
          onChange={(e) => setHoldingNo(e.target.value)}
          placeholder="e.g. MNN-004512 (from the demand notice / receipt)"
          maxLength={64}
          className="mt-1 w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm"
        />
      </label>
      <label className="mb-2 block text-xs font-medium text-slate-700">
        Remarks
        <input
          value={remarks}
          onChange={(e) => setRemarks(e.target.value)}
          placeholder="e.g. owner showed 2025-26 receipt"
          maxLength={500}
          className="mt-1 w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm"
        />
      </label>
      {error && <p className="mb-2 text-xs text-red-700">{error}</p>}
      <div className="flex gap-2">
        <button
          type="button"
          onClick={submit}
          disabled={busy}
          className="inline-flex items-center gap-1 rounded-md bg-purple-700 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
        >
          {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />} Send to Tax Daroga
        </button>
        <button
          type="button"
          onClick={() => setOpen(false)}
          className="rounded-md border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700"
        >
          Cancel
        </button>
      </div>
    </div>
  );
}
