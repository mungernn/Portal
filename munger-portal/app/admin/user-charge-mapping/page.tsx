"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { AlertCircle, CheckCircle2, Loader2, RefreshCw } from "lucide-react";
import { AdminHeader } from "@/components/admin-header";
import { useAdminGuard } from "@/lib/use-admin-guard";
import {
  applyUserChargeMapping,
  fetchUserChargeMapping,
  reissueUserChargeNotices,
  type UserChargeMappingOverview,
  type UserTypeInUse,
} from "@/lib/user-charge-mapping-api";

const VIEW_ROLES = ["commissioner", "deputy_commissioner", "city_manager", "tax_daroga"];
const KEEP = "__keep__";

const STATUS: Record<UserTypeInUse["status"], { label: string; cls: string }> = {
  current: { label: "New category", cls: "bg-green-100 text-green-800" },
  old: { label: "Old category", cls: "bg-amber-100 text-amber-800" },
  unknown: { label: "Not recognised", cls: "bg-red-100 text-red-800" },
};

const sized = (c: string) => c.startsWith("Shop (") || c.includes("marriage hall");
const typeLabel = (t: string) => (t === "" ? "(no user type entered)" : t);
const fmtTime = (v: string | null) => (v ? new Date(v).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }) : "");

export default function UserChargeMappingPage() {
  const admin = useAdminGuard();
  const [data, setData] = useState<UserChargeMappingOverview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [choice, setChoice] = useState<Record<string, string>>({});
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const d = await fetchUserChargeMapping();
      setData(d);
      setError(null);
      // Old and near-matching types start on their suggested category; current ones and blanks start on "keep".
      setChoice((prev) => {
        const next: Record<string, string> = {};
        for (const t of d.types) next[t.type] = prev[t.type] ?? (t.status !== "current" && t.suggestion ? t.suggestion : KEEP);
        return next;
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load.");
    }
  }, []);

  useEffect(() => {
    if (admin && VIEW_ROLES.includes(admin.role)) void load();
  }, [admin, load]);

  // Live progress while a re-issue run is going.
  useEffect(() => {
    if (!data?.refreshRunning) return;
    const t = setInterval(() => void load(), 5000);
    return () => clearInterval(t);
  }, [data?.refreshRunning, load]);

  const pending = useMemo(
    () => (data ? data.types.filter((t) => choice[t.type] && choice[t.type] !== KEEP && choice[t.type] !== t.type) : []),
    [data, choice],
  );
  const pendingHoldings = pending.reduce((s, t) => s + t.holdings, 0);

  async function apply() {
    setBusy(true);
    setError(null);
    try {
      const r = await applyUserChargeMapping(pending.map((t) => ({ from: t.type, to: choice[t.type]! })));
      setNotice(
        `${r.changed} holding(s) moved to the new categories.` +
          (r.reissueStarted
            ? ` ${r.staleNoticeHoldings} open demand notice(s) at the old user charge are being re-issued at the new rates - progress below.`
            : r.staleNoticeHoldings > 0
              ? ` ${r.staleNoticeHoldings} open demand notice(s) still carry the old user charge - re-issue them below once the running demand refresh finishes.`
              : ""),
      );
      setChoice({});
      setConfirming(false);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not apply the mapping.");
    } finally {
      setBusy(false);
    }
  }

  async function reissue() {
    setBusy(true);
    setError(null);
    try {
      const r = await reissueUserChargeNotices();
      setNotice(`Re-issuing ${r.staleNoticeHoldings} demand notice(s) at the new rates - progress below.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not start.");
    } finally {
      setBusy(false);
    }
  }

  if (!admin) return <div className="flex min-h-screen items-center justify-center text-sm text-slate-400">Loading…</div>;
  const canApply = admin.role === "commissioner";

  return (
    <div className="min-h-screen bg-slate-50">
      <AdminHeader admin={admin} />
      <main className="mx-auto max-w-6xl px-6 py-8">
        <h1 className="mb-1 text-2xl font-semibold text-slate-900">User Charge - Bulk Category Change</h1>
        <p className="mb-5 text-sm text-slate-500">
          Every solid waste user type in use, with its number of holdings. Map each old or unrecognised type to a new category and apply it
          to all those holdings at once. Shops and marriage halls get their size slab (upto / above 1000 sq ft; upto 4000 / 8000 / above
          8000 sq ft) from each holding&apos;s built-up area. Open demand notices printed at the old user charge are then re-issued at the
          new rates (same reminder number).
        </p>

        {!VIEW_ROLES.includes(admin.role) && (
          <div role="alert" className="rounded-md border border-red-200 bg-red-50 p-4 text-sm text-red-700">
            This page is not available for this login.
          </div>
        )}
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

        {data && (
          <>
            <section className="mb-6 overflow-x-auto rounded-xl border border-slate-200 bg-white">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-left text-xs uppercase text-slate-500">
                  <tr>
                    <th className="px-3 py-2">User type now</th>
                    <th className="px-3 py-2 text-right">Holdings</th>
                    <th className="px-3 py-2">Status</th>
                    <th className="px-3 py-2">Change to</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.types.map((t) => {
                    const c = choice[t.type] ?? KEEP;
                    const changing = c !== KEEP && c !== t.type;
                    return (
                      <tr key={t.type || "(blank)"} className={changing ? "bg-yellow-50/60" : undefined}>
                        <td className="px-3 py-2 align-top">
                          <div className="font-medium text-slate-900">{typeLabel(t.type)}</div>
                          {t.monthlyRate !== null && <div className="text-xs text-slate-500">₹{t.monthlyRate} a month</div>}
                        </td>
                        <td className="px-3 py-2 text-right align-top font-medium">{t.holdings.toLocaleString("en-IN")}</td>
                        <td className="px-3 py-2 align-top">
                          <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${STATUS[t.status].cls}`}>
                            {STATUS[t.status].label}
                          </span>
                        </td>
                        <td className="px-3 py-2 align-top">
                          <select
                            value={c}
                            disabled={!canApply}
                            onChange={(e) => setChoice((p) => ({ ...p, [t.type]: e.target.value }))}
                            className="w-full max-w-md rounded-md border border-slate-300 px-2 py-1.5 text-sm disabled:bg-slate-50"
                          >
                            <option value={KEEP}>{t.type === "" ? "Leave without a type" : "Keep as it is"}</option>
                            {data.categories.map((k) => (
                              <option key={k.name} value={k.name}>
                                {k.name} - ₹{k.monthly}/month
                              </option>
                            ))}
                          </select>
                          {changing && sized(c) && (
                            <div className="mt-1 text-xs text-slate-500">Size slab picked by each holding&apos;s built-up area.</div>
                          )}
                          {t.type === "" && changing && (
                            <div className="mt-1 text-xs text-amber-700">
                              All holdings with no user type will get this category - check that it fits them.
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {canApply && (
                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 p-3">
                  <p className="text-sm text-slate-600">
                    {pending.length === 0
                      ? "No change chosen."
                      : `${pending.length} user type(s), ${pendingHoldings.toLocaleString("en-IN")} holding(s) will be changed.`}
                  </p>
                  <button
                    type="button"
                    disabled={pending.length === 0 || busy}
                    onClick={() => setConfirming(true)}
                    className="rounded-md bg-nnm-blue px-5 py-2 text-sm font-medium text-white disabled:opacity-50"
                  >
                    Apply to all these holdings
                  </button>
                </div>
              )}
              {!canApply && (
                <p className="border-t border-slate-100 p-3 text-xs text-slate-500">Only the Municipal Commissioner can apply a change.</p>
              )}
            </section>

            <section className="rounded-xl border border-slate-200 bg-white p-4">
              <h2 className="mb-1 text-base font-semibold text-slate-900">Demand notices at the old user charge</h2>
              <p className="mb-3 text-sm text-slate-600">
                <b>{data.staleNoticeHoldings.toLocaleString("en-IN")}</b> holding(s) have an open demand notice whose user charge does not
                match the new rates. Collection is refused against such a notice; re-issuing gives each holding a fresh notice at the new
                rates, with the same reminder number.
              </p>
              {canApply && (
                <button
                  type="button"
                  onClick={reissue}
                  disabled={busy || data.refreshRunning || data.staleNoticeHoldings === 0}
                  className="inline-flex items-center gap-2 rounded-md border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  <RefreshCw className="h-4 w-4" /> Re-issue them at the new rates
                </button>
              )}
              {data.refreshRunning && (
                <p className="mt-2 flex items-center gap-2 text-sm text-amber-700">
                  <Loader2 className="h-4 w-4 animate-spin" /> A demand refresh is running - this page updates by itself.
                </p>
              )}
              {data.runs.length > 0 && (
                <ul className="mt-4 divide-y divide-slate-100 text-sm">
                  {data.runs.map((r) => (
                    <li key={r.id} className="py-2">
                      <div>
                        {fmtTime(r.started_at)} · {r.started_by} · <b className="capitalize">{r.status}</b> · {r.processed} re-issued
                        {r.total !== null ? ` of ${r.total}` : ""}
                        {r.failed ? `, ${r.failed} could not be re-issued` : ""}
                      </div>
                      {r.errors?.length > 0 && (
                        <details className="mt-1 text-xs text-slate-600">
                          <summary className="cursor-pointer text-red-700">Show the holdings not re-issued and why</summary>
                          <ul className="mt-1 max-h-60 overflow-auto">
                            {r.errors.map((e) => (
                              <li key={e.holdingNo}>
                                <b>{e.holdingNo}</b>: {e.message}
                              </li>
                            ))}
                          </ul>
                        </details>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </>
        )}

        {confirming && data && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
            <div role="dialog" className="max-h-[85vh] w-full max-w-2xl overflow-auto rounded-xl bg-white p-5 shadow-xl">
              <h3 className="mb-2 text-lg font-semibold text-slate-900">
                Change the user type of {pendingHoldings.toLocaleString("en-IN")} holding(s)?
              </h3>
              <ul className="mb-4 space-y-1 text-sm">
                {pending.map((t) => (
                  <li key={t.type || "(blank)"}>
                    <b>{typeLabel(t.type)}</b> ({t.holdings}) → {choice[t.type]}
                  </li>
                ))}
              </ul>
              <p className="mb-4 text-xs text-slate-500">
                Every change is logged. Open demand notices that carry the old user charge are re-issued at the new rates straight after.
              </p>
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setConfirming(false)} className="rounded-md border border-slate-300 px-4 py-2 text-sm">
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={apply}
                  disabled={busy}
                  className="inline-flex items-center gap-2 rounded-md bg-nnm-blue px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
                >
                  {busy && <Loader2 className="h-4 w-4 animate-spin" />} Apply
                </button>
              </div>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
