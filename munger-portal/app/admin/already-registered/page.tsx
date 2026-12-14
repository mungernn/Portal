"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertCircle, CheckCircle2, Loader2 } from "lucide-react";
import { AdminHeader } from "@/components/admin-header";
import { useAdminGuard } from "@/lib/use-admin-guard";
import { decideAlreadyRegistered, fetchAlreadyRegistered, type AlreadyRegisteredReport } from "@/lib/survey-field-api";

const STATUS: Record<AlreadyRegisteredReport["status"], string> = {
  pending: "bg-amber-100 text-amber-800",
  approved: "bg-green-100 text-green-800",
  rejected: "bg-red-100 text-red-800",
};

function Side({ title, rows }: { title: string; rows: [string, string | number | null | undefined][] }) {
  return (
    <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
      <p className="mb-1 text-xs font-semibold uppercase text-slate-500">{title}</p>
      <dl className="grid grid-cols-[110px_1fr] gap-x-2 gap-y-0.5 text-sm">
        {rows.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-slate-500">{k}</dt>
            <dd className="text-slate-900">{v === null || v === undefined || v === "" ? "-" : v}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

/**
 * "Already registered" reports from the MIG / uploaded-holding survey. The Tax Daroga compares the surveyed record with
 * the existing holding and approves (the record is closed; a duplicate holding made from it is blocked) or rejects.
 * Field staff see their own reports here.
 */
export default function AlreadyRegisteredPage() {
  const admin = useAdminGuard();
  const [tab, setTab] = useState<"pending" | "decided">("pending");
  const [data, setData] = useState<{ reports: AlreadyRegisteredReport[]; canDecide: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [notes, setNotes] = useState<Record<number, string>>({});
  const [busy, setBusy] = useState<number | null>(null);

  const load = useCallback(async () => {
    try {
      setData(await fetchAlreadyRegistered(tab));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load.");
    }
  }, [tab]);

  useEffect(() => {
    if (admin) void load();
  }, [admin, load]);

  async function decide(r: AlreadyRegisteredReport, approve: boolean) {
    setBusy(r.id);
    setError(null);
    try {
      await decideAlreadyRegistered(r.id, approve, notes[r.id] ?? "");
      setNotice(
        approve
          ? `Approved - ${r.recordLabel} closed as already registered as ${r.existingHoldingNo}.`
          : `Rejected - ${r.recordLabel} stays open for survey.`,
      );
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save.");
    } finally {
      setBusy(null);
    }
  }

  if (!admin) return <div className="flex min-h-screen items-center justify-center text-sm text-slate-400">Loading…</div>;

  return (
    <div className="min-h-screen bg-slate-50">
      <AdminHeader admin={admin} />
      <main className="mx-auto max-w-5xl px-6 py-8">
        <h1 className="mb-1 text-2xl font-semibold text-slate-900">Already Registered - Survey Reports</h1>
        <p className="mb-5 text-sm text-slate-500">
          Properties found during the MIG / uploaded-holding survey to be already registered. The Tax Daroga compares the surveyed record
          with the existing holding and approves or rejects. On approval the old record is closed as already registered; a duplicate holding
          already made from it is blocked (no demand notice, no payment) and marked as a duplicate - this can be undone from Disputed
          Holdings.
        </p>
        <div className="mb-4 flex gap-2">
          {(["pending", "decided"] as const).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setTab(t)}
              className={`rounded-md px-4 py-1.5 text-sm font-semibold ${tab === t ? "bg-nnm-blue text-white" : "border border-slate-300 bg-white text-slate-700"}`}
            >
              {t === "pending" ? "Waiting for decision" : "Decided"}
            </button>
          ))}
        </div>
        {error && (
          <div role="alert" className="mb-4 flex items-center gap-2 rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700">
            <AlertCircle className="h-4 w-4 shrink-0" /> {error}
          </div>
        )}
        {notice && (
          <div className="mb-4 flex items-center gap-2 rounded-md border border-green-200 bg-green-50 p-3 text-sm text-green-800">
            <CheckCircle2 className="h-4 w-4 shrink-0" /> {notice}
          </div>
        )}
        {!data ? (
          <p className="text-sm text-slate-400">Loading…</p>
        ) : data.reports.length === 0 ? (
          <div className="rounded-xl border border-slate-200 bg-white p-6 text-center text-sm text-slate-500">
            {tab === "pending" ? "Nothing waiting." : "Nothing decided yet."}
          </div>
        ) : (
          <ul className="space-y-3">
            {data.reports.map((r) => (
              <li key={r.id} className="rounded-xl border border-slate-200 bg-white p-4">
                <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="font-semibold text-slate-900">
                      {r.recordLabel} → already registered as <span className="font-mono">{r.existingHoldingNo}</span>
                    </p>
                    <p className="text-xs text-slate-500">
                      Ward {r.ward ?? "-"} · reported by {r.reportedBy} on {r.reportedAt}
                      {r.remarks ? ` · "${r.remarks}"` : ""}
                    </p>
                  </div>
                  <span className={`rounded-full px-2 py-0.5 text-xs font-semibold capitalize ${STATUS[r.status]}`}>{r.status}</span>
                </div>
                <div className="grid gap-3 md:grid-cols-2">
                  <Side
                    title="Surveyed record"
                    rows={[
                      ["Owner", r.surveyed?.owner],
                      ["Relation", r.surveyed?.relative],
                      ["Old holding", r.surveyed?.oldHoldingNo],
                      ["Old PID", r.surveyed?.oldPid],
                      ["Address", r.surveyed?.address],
                    ]}
                  />
                  <Side
                    title={`Existing holding ${r.existingHoldingNo}`}
                    rows={[
                      ["Owner", r.existing?.owner],
                      ["Relation", r.existing?.relative],
                      ["Ward", r.existing?.ward],
                      ["Address", r.existing?.address],
                      ["Old holding", r.existing?.oldHoldingNo],
                      ["Mobile", r.existing?.mobile],
                      ["Built-up", r.existing?.builtUpSqft ? `${Math.round(r.existing.builtUpSqft)} sq ft` : null],
                    ]}
                  />
                </div>
                {r.status !== "pending" && (
                  <p className="mt-2 text-xs text-slate-600">
                    {r.status === "approved" ? "Approved" : "Rejected"} by {r.decidedBy} on {r.decidedAt}
                    {r.decisionNote ? ` - ${r.decisionNote}` : ""}
                  </p>
                )}
                {r.status === "pending" && data.canDecide && (
                  <div className="mt-3 flex flex-wrap items-end gap-2">
                    <input
                      value={notes[r.id] ?? ""}
                      onChange={(e) => setNotes((n) => ({ ...n, [r.id]: e.target.value }))}
                      placeholder="Note (required to reject)"
                      maxLength={500}
                      className="min-w-[240px] flex-1 rounded-md border border-slate-300 px-3 py-1.5 text-sm"
                    />
                    <button
                      type="button"
                      disabled={busy !== null}
                      onClick={() => void decide(r, true)}
                      className="inline-flex items-center gap-1 rounded-md bg-green-700 px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-50"
                    >
                      {busy === r.id && <Loader2 className="h-3.5 w-3.5 animate-spin" />} Approve - already registered
                    </button>
                    <button
                      type="button"
                      disabled={busy !== null}
                      onClick={() => void decide(r, false)}
                      className="rounded-md border border-red-300 px-3 py-1.5 text-sm font-semibold text-red-700 disabled:opacity-50"
                    >
                      Reject
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </main>
    </div>
  );
}
