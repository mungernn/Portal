"use client";

import { useEffect, useState } from "react";
import { AlertCircle, AlertTriangle, CheckCircle2, Loader2, Search } from "lucide-react";
import { AdminHeader } from "@/components/admin-header";
import { useAdminGuard } from "@/lib/use-admin-guard";
import { fetchPrevYearBasis, savePrevYearBasis, type PrevYearBasis, type PrevYearBasisView } from "@/lib/prev-year-basis-api";

const ROLES = ["tax_daroga", "city_manager", "deputy_commissioner", "commissioner"];
const LABEL: Record<PrevYearBasis, string> = { imported: "Imported figures", survey: "Present survey figures" };
const inr = (n: number | null) =>
  n === null ? "-" : `₹${n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export default function PrevYearBasisPage() {
  const admin = useAdminGuard();
  const [holding, setHolding] = useState("");
  const [view, setView] = useState<PrevYearBasisView | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [choice, setChoice] = useState<PrevYearBasis>("imported");
  const [reason, setReason] = useState("");

  async function load(h: string) {
    if (!h.trim()) return;
    setLoading(true);
    setError(null);
    setDone(null);
    try {
      const v = await fetchPrevYearBasis(h);
      setView(v);
      setChoice(v.basis);
      setReason("");
    } catch (err) {
      setView(null);
      setError(err instanceof Error ? err.message : "Could not load the holding.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    const h = new URLSearchParams(window.location.search).get("holding");
    if (h && admin) {
      setHolding(h);
      load(h);
    }
  }, [admin]);

  async function save() {
    if (!view) return;
    setSaving(true);
    setError(null);
    try {
      const v = await savePrevYearBasis(view.holdingNo, choice, reason);
      setView(v);
      setReason("");
      setDone(
        `Saved. Previous years of ${v.holdingNo} are now charged at the ${LABEL[v.basis].toLowerCase()}. Issue a fresh demand notice for the new amount.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save.");
    } finally {
      setSaving(false);
    }
  }

  if (!admin) return null;
  if (!ROLES.includes(admin.role))
    return (
      <div className="min-h-screen bg-slate-50">
        <AdminHeader admin={admin} />
        <p className="mx-auto max-w-5xl px-4 py-10 text-slate-600">This page is not available for your login.</p>
      </div>
    );
  const canSet = admin.role === "tax_daroga";
  const differs = view?.years.some((y) => y.imported !== null && y.survey !== null && Math.abs(y.imported - y.survey) > 0.005);

  return (
    <div className="min-h-screen bg-slate-50">
      <AdminHeader admin={admin} />
      <main className="mx-auto max-w-5xl space-y-5 px-4 py-8">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Previous-Year Tax Figures</h1>
          <p className="mt-1 text-sm text-slate-600">
            Years before {view?.surveyFromYear ?? "2026-27"} are charged at the holding&apos;s imported figure where there is one, so an
            arrear already put on a demand notice does not change when the holding is edited. From {view?.surveyFromYear ?? "2026-27"} every
            year is charged at the present survey figure.
            {canSet
              ? " You can set a holding's previous years to the present survey figure where that is intended."
              : " The Tax Daroga can change this for a holding."}
          </p>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            load(holding);
          }}
          className="flex flex-wrap items-end gap-3 rounded-xl border border-slate-200 bg-white p-4"
        >
          <label className="text-sm font-medium text-slate-700">
            Holding number
            <input
              value={holding}
              onChange={(e) => setHolding(e.target.value)}
              placeholder="e.g. MUNG-02450"
              className="mt-1 block w-56 rounded-md border border-slate-300 px-3 py-2 text-sm"
            />
          </label>
          <button
            disabled={loading || !holding.trim()}
            className="inline-flex items-center gap-1.5 rounded-md bg-nnm-blue px-4 py-2 text-sm font-semibold text-white disabled:opacity-60"
          >
            {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
            Show
          </button>
        </form>

        {error && (
          <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            {error}
          </div>
        )}
        {done && (
          <div className="flex items-start gap-2 rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-800">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
            {done}
          </div>
        )}

        {view && (
          <>
            <div className="rounded-xl border border-slate-200 bg-white p-4 text-sm">
              <div className="flex flex-wrap gap-x-8 gap-y-1">
                <span>
                  <b>{view.holdingNo}</b> · {view.ownerName}
                </span>
                <span>Ward {view.ward ?? "-"}</span>
                <span>Tax paid till {view.taxPaidTillYear ?? "-"}</span>
                <span>
                  Previous years charged at:{" "}
                  <b className={view.basis === "survey" ? "text-amber-700" : "text-slate-900"}>{LABEL[view.basis]}</b>
                </span>
              </div>
            </div>

            <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-xs uppercase text-slate-500">
                  <tr>
                    <th className="px-3 py-2 text-left">Year</th>
                    <th className="px-3 py-2 text-right">Imported figure</th>
                    <th className="px-3 py-2 text-right">Present survey figure</th>
                    <th className="px-3 py-2 text-right">Charged now</th>
                  </tr>
                </thead>
                <tbody>
                  {view.years.map((y) => {
                    const diff = y.imported !== null && y.survey !== null && Math.abs(y.imported - y.survey) > 0.005;
                    return (
                      <tr key={y.year} className={`border-t border-slate-100 ${diff ? "bg-amber-50" : ""}`}>
                        <td className="px-3 py-2">{y.year}</td>
                        <td className="px-3 py-2 text-right">
                          {y.imported === null ? <span className="text-slate-400">none - survey used</span> : inr(y.imported)}
                        </td>
                        <td className="px-3 py-2 text-right">{inr(y.survey)}</td>
                        <td className="px-3 py-2 text-right font-semibold">
                          {inr(y.used)}
                          {y.overridden && <span className="ml-1 text-xs font-normal text-slate-500">(fixed by override)</span>}
                        </td>
                      </tr>
                    );
                  })}
                  {view.years.length === 0 && (
                    <tr>
                      <td colSpan={4} className="px-3 py-6 text-center text-slate-400">
                        No unpaid year before {view.surveyFromYear} - nothing to choose.
                      </td>
                    </tr>
                  )}
                </tbody>
                {view.years.length > 0 && (
                  <tfoot className="border-t-2 border-slate-200 bg-slate-50 text-sm">
                    {(["imported", "survey"] as PrevYearBasis[]).map((b) => (
                      <tr key={b} className={view.basis === b ? "font-semibold" : "text-slate-600"}>
                        <td className="px-3 py-2" colSpan={3}>
                          Total arrear with {LABEL[b].toLowerCase()}
                          {view.basis === b ? " (now)" : ""}
                        </td>
                        <td className="px-3 py-2 text-right">
                          {inr(view.totals[b].arrear)} + penalty {inr(view.totals[b].penalty)}
                        </td>
                      </tr>
                    ))}
                  </tfoot>
                )}
              </table>
            </div>
            {view.years.length > 0 && !differs && (
              <p className="text-sm text-slate-500">
                The imported and survey figures are the same for every year (or there is no imported figure), so the choice makes no
                difference.
              </p>
            )}

            {view.unsettledNotices.length > 0 && (
              <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <div>
                  Unpaid demand notice{view.unsettledNotices.length > 1 ? "s" : ""} for this holding:{" "}
                  {view.unsettledNotices
                    .map((n) => `${n.formattedDemandNo} (${n.noticeDate}, ₹${Number(n.totalAmountDemanded).toLocaleString("en-IN")})`)
                    .join("; ")}
                  . A change here does not alter a notice already issued; issue a fresh notice after the change.
                </div>
              </div>
            )}

            {canSet && view.years.length > 0 && (
              <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
                <h2 className="text-sm font-semibold text-slate-800">Charge this holding&apos;s previous years at</h2>
                <div className="flex flex-wrap gap-4 text-sm">
                  {(["imported", "survey"] as PrevYearBasis[]).map((b) => (
                    <label key={b} className="flex items-center gap-2">
                      <input type="radio" name="basis" checked={choice === b} onChange={() => setChoice(b)} />
                      {LABEL[b]}
                      {b === "imported" ? " (default)" : ""}
                    </label>
                  ))}
                </div>
                <label className="block text-sm font-medium text-slate-700">
                  Reason (kept on record)
                  <textarea
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    rows={2}
                    maxLength={500}
                    placeholder="e.g. owner's objection heard; resurvey figure accepted for 2025-26"
                    className="mt-1 block w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                  />
                </label>
                <button
                  type="button"
                  onClick={save}
                  disabled={saving || choice === view.basis || reason.trim().length < 5}
                  className="inline-flex items-center gap-1.5 rounded-md bg-nnm-blue px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
                >
                  {saving && <Loader2 className="h-4 w-4 animate-spin" />}
                  Save
                </button>
                {choice === view.basis && <span className="ml-3 text-xs text-slate-500">Choose the other figures to change.</span>}
              </div>
            )}

            {view.log.length > 0 && (
              <div className="rounded-xl border border-slate-200 bg-white p-4 text-sm">
                <h2 className="mb-2 font-semibold text-slate-800">Changes</h2>
                <ul className="space-y-1">
                  {view.log.map((l, i) => (
                    <li key={i}>
                      {new Date(l.setAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })} - <b>{LABEL[l.basis]}</b> by {l.setBy}:{" "}
                      {l.reason}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </>
        )}
      </main>
    </div>
  );
}
