"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { AlertCircle, ClipboardCheck, Loader2 } from "lucide-react";
import { OperatorHeader } from "@/components/operator-header";
import { useOperatorGuard } from "@/lib/use-operator-guard";
import { fetchOperatorSurveys, type OperatorSurveyTab, type SurveyCapture } from "@/lib/survey-capture-api";

const STAGE: Record<string, string> = {
  tax_daroga: "Tax Daroga",
  city_manager: "City Manager",
  deputy_commissioner: "DMC",
};
const dt = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }) : "-";

/**
 * Surveys forwarded by Tax / MIG Surveyors with only the GPS location and a photo: the counter operator enters every
 * detail from the surveyor's filled survey form (and uploads its PDF); it then goes Tax Daroga -> City Manager -> DMC.
 */
export default function OperatorSurveyEntriesPage() {
  const operator = useOperatorGuard();
  const [tab, setTab] = useState<OperatorSurveyTab>("to_enter");
  const [rows, setRows] = useState<SurveyCapture[] | null>(null);
  const [counts, setCounts] = useState<{ toEnter: number; sentBack: number } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!operator) return;
    setRows(null);
    setError(null);
    fetchOperatorSurveys(tab)
      .then((r) => {
        setRows(r.captures);
        setCounts(r.counts);
      })
      .catch((e) => setError(e instanceof Error ? e.message : "Could not load."));
  }, [operator, tab]);

  if (!operator) return <div className="flex min-h-screen items-center justify-center text-sm text-slate-400">Loading…</div>;

  const tabBtn = (t: OperatorSurveyTab, label: string, n?: number) => (
    <button
      onClick={() => setTab(t)}
      className={`inline-flex items-center gap-2 rounded-md px-3 py-1.5 text-sm font-semibold ${
        tab === t ? "bg-nnm-blue text-white" : "border border-slate-200 text-slate-600 hover:bg-slate-100"
      }`}
    >
      {label}
      {n !== undefined && (
        <span className={`rounded-full px-2 py-0.5 text-xs ${n > 0 ? "bg-red-600 text-white" : "bg-slate-100 text-slate-600"}`}>{n}</span>
      )}
    </button>
  );

  return (
    <div className="min-h-screen bg-slate-50">
      <OperatorHeader operator={operator} />
      <main className="mx-auto max-w-4xl px-6 py-10">
        <h1 className="mb-1 flex items-center gap-2 text-2xl font-semibold text-slate-900">
          <ClipboardCheck className="h-6 w-6" /> Surveys to Enter
        </h1>
        <p className="mb-6 text-sm text-slate-500">
          Holdings the Tax / MIG Surveyors surveyed and sent with the GPS location and a photo. Enter every detail from the surveyor&apos;s
          filled survey form and upload its PDF - it then goes to the Tax Daroga, the City Manager and the DMC.
        </p>
        <div className="mb-5 flex flex-wrap gap-2">
          {tabBtn("to_enter", "To enter", counts?.toEnter)}
          {tabBtn("sent_back", "Sent back", counts?.sentBack)}
          {tabBtn("entered", "Entered")}
        </div>
        {error && (
          <div role="alert" className="flex items-center gap-2 rounded-md border border-red-200 bg-red-50 p-4 text-sm text-red-700">
            <AlertCircle className="h-4 w-4" /> {error}
          </div>
        )}
        {!rows && !error ? (
          <Loader2 className="h-5 w-5 animate-spin text-slate-400" />
        ) : rows && rows.length === 0 ? (
          <p className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-500">Nothing here.</p>
        ) : (
          <div className="space-y-3">
            {rows?.map((c) => (
              <div key={c.id} className="flex items-start justify-between gap-4 rounded-xl border border-slate-200 bg-white p-4">
                <div className="min-w-0 text-sm">
                  <p className="font-semibold text-slate-900">
                    <span className="font-mono">{c.holding_no}</span> - {c.owner_name}
                    <span className="ml-2 rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600">
                      {c.kind === "mig" ? "Old MIG holding" : "Survey worklist"}
                    </span>
                  </p>
                  <p className="text-xs text-slate-500">
                    Ward {c.ward ?? "-"}
                    {c.old_holding_no ? ` · old holding ${c.old_holding_no}` : ""}
                    {c.address ? ` · ${c.address}` : ""}
                  </p>
                  <p className="mt-1 text-xs text-slate-600">
                    Surveyed by {c.captured_by_name} ({c.captured_by_role === "mig_surveyor" ? "MIG Surveyor" : "Tax Surveyor"}),{" "}
                    {dt(c.captured_at)}
                    {c.remarks ? ` - "${c.remarks}"` : ""}
                  </p>
                  {c.status === "entered" && (
                    <p className="mt-1 text-xs text-slate-600">
                      Entered by {c.entered_by_name ?? "-"}, {dt(c.entered_at)} -{" "}
                      {c.request_status === "pending"
                        ? `with the ${STAGE[c.current_stage ?? ""] ?? c.current_stage}`
                        : c.request_status === "approved"
                          ? "approved"
                          : c.request_status === "rejected"
                            ? "rejected"
                            : "sent back"}
                    </p>
                  )}
                  {c.request_status === "reverted" && (
                    <p className="mt-1 text-xs font-medium text-red-700">
                      Sent back{c.reverted_by ? ` by ${c.reverted_by}` : ""}: {c.revert_comment ?? "-"}
                    </p>
                  )}
                </div>
                {(c.status === "with_operator" || c.request_status === "reverted") && (
                  <Link
                    href={`/operator/survey-entries/${c.id}`}
                    className={`shrink-0 rounded-md px-3 py-1.5 text-xs font-semibold text-white ${c.status === "with_operator" ? "bg-nnm-blue" : "bg-red-600"}`}
                  >
                    {c.status === "with_operator" ? "Enter details" : "Correct & resend"}
                  </Link>
                )}
              </div>
            ))}
          </div>
        )}
      </main>
    </div>
  );
}
