"use client";

import { useEffect, useState } from "react";
import { ArrowRight, CheckCircle2, Loader2, RotateCcw, Search, XCircle } from "lucide-react";
import { AdminHeader } from "@/components/admin-header";
import { useAdminGuard } from "@/lib/use-admin-guard";
import { cmDecide, fetchUsageReviews, tdDecide, type ReviewStatus, type UsageReview } from "@/lib/usage-review-api";

const ROLES = ["tax_daroga", "city_manager", "commissioner", "deputy_commissioner"];
const inr = (n: number | null | undefined) =>
  n == null ? "-" : `₹${n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const dt = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }) : "-";
const input = "rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-nnm-blue focus:outline-none";
const btn = "inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-semibold disabled:opacity-50";

const TABS: [ReviewStatus, string][] = [
  ["pending_td", "With Tax Daroga"],
  ["pending_cm", "With City Manager"],
  ["approved", "Changed"],
  ["no_change", "No change"],
  ["stale", "Floor edited meanwhile"],
];

function Row({
  r,
  factor,
  selectable,
  selected,
  onSelect,
  canPickOther,
  usageTypes,
  onDone,
}: {
  r: UsageReview;
  factor: (u: string | null) => string;
  selectable: boolean;
  selected: boolean;
  onSelect: (v: boolean) => void;
  canPickOther: boolean;
  usageTypes: { name: string; factor: number }[];
  onDone: (msg: string) => void;
}) {
  const [other, setOther] = useState(false);
  const [usage, setUsage] = useState(r.suggested_usage);
  const [remarks, setRemarks] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const to = r.status === "pending_td" ? r.suggested_usage : r.to_usage;
  const diff = r.estimated_tax != null && r.current_tax != null ? r.estimated_tax - r.current_tax : null;
  return (
    <div className="flex gap-3 rounded-xl border border-slate-200 bg-white p-3 text-sm">
      {selectable && (
        <input
          type="checkbox"
          aria-label={`Select ${r.holding_no} ${r.floor_label}`}
          checked={selected}
          onChange={(e) => onSelect(e.target.checked)}
          className="mt-1"
        />
      )}
      <div className="min-w-0 flex-1 space-y-1.5">
        <p>
          <b className="font-mono">{r.holding_no}</b> - {r.owner_name} · ward {r.ward ?? "-"} · <b>{r.floor_label}</b>,{" "}
          {r.area_sqft.toLocaleString("en-IN")} sq ft
          {r.const_type ? ` · ${r.const_type}` : ""}
          {r.occupancy ? ` · ${r.occupancy}` : ""}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded bg-slate-100 px-2 py-0.5">
            {r.from_usage} <b>({factor(r.from_usage)})</b>
          </span>
          {to && (
            <>
              <ArrowRight className="h-4 w-4 text-slate-400" />
              <span className="rounded bg-green-50 px-2 py-0.5 text-green-900">
                {to} <b>({factor(to)})</b>
              </span>
            </>
          )}
        </div>
        <p className="text-xs text-slate-600">{r.rule_note}</p>
        {(r.status === "pending_td" || r.status === "pending_cm") && (
          <p className="text-xs">
            Annual tax of the holding: {inr(r.current_tax)} → <b>{inr(r.estimated_tax)}</b>
            {diff != null && diff !== 0 && (
              <span className={diff > 0 ? "text-red-700" : "text-green-700"}>
                {" "}
                ({diff > 0 ? "+" : ""}
                {inr(diff)})
              </span>
            )}
          </p>
        )}
        {r.status === "approved" && r.applied_at && (
          <p className="text-xs">
            Annual tax {inr(r.tax_before)} → <b>{inr(r.tax_after)}</b>, recalculated {dt(r.applied_at)}
          </p>
        )}
        <p className="text-xs text-slate-500">
          Flagged {dt(r.flagged_at)}
          {r.td_by_name ? ` · Tax Daroga: ${r.td_by_name}, ${dt(r.td_at)}${r.td_remarks ? ` - ${r.td_remarks}` : ""}` : ""}
          {r.cm_by_name ? ` · City Manager: ${r.cm_by_name}, ${dt(r.cm_at)}${r.cm_remarks ? ` - ${r.cm_remarks}` : ""}` : ""}
        </p>
        {r.status === "pending_td" && r.cm_remarks && (
          <p className="rounded bg-amber-50 px-2 py-1 text-xs text-amber-900">Sent back by the City Manager: {r.cm_remarks}</p>
        )}
        {canPickOther &&
          (other ? (
            <div className="space-y-2 rounded-md border border-dashed border-slate-300 p-2">
              <select value={usage} onChange={(e) => setUsage(e.target.value)} aria-label="Usage type" className={`${input} w-full`}>
                {usageTypes.map((u) => (
                  <option key={u.name} value={u.name}>
                    {u.name} ({u.factor})
                  </option>
                ))}
              </select>
              <input
                value={remarks}
                onChange={(e) => setRemarks(e.target.value)}
                placeholder="Remarks (optional)"
                className={`${input} w-full`}
              />
              {error && <p className="text-xs text-red-700">{error}</p>}
              <div className="flex gap-2">
                <button
                  className={`${btn} bg-nnm-blue text-white`}
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    setError(null);
                    try {
                      await tdDecide([r.id], "change", usage, remarks);
                      onDone(`${r.holding_no} ${r.floor_label}: sent to the City Manager.`);
                    } catch (e) {
                      setError(e instanceof Error ? e.message : "Could not save.");
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  Approve this type
                </button>
                <button className={`${btn} border border-slate-300`} onClick={() => setOther(false)}>
                  Cancel
                </button>
              </div>
            </div>
          ) : (
            <button className="text-xs font-semibold text-nnm-blue underline" onClick={() => setOther(true)}>
              Choose another type for this floor
            </button>
          ))}
      </div>
    </div>
  );
}

export default function UsageReviewsPage() {
  const admin = useAdminGuard();
  const [status, setStatus] = useState<ReviewStatus>("pending_td");
  const [ward, setWard] = useState("");
  const [q, setQ] = useState("");
  const [query, setQuery] = useState("");
  const [data, setData] = useState<Awaited<ReturnType<typeof fetchUsageReviews>> | null>(null);
  const [sel, setSel] = useState<Set<number>>(new Set());
  const [remarks, setRemarks] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [started, setStarted] = useState(false);

  useEffect(() => {
    if (!admin || started) return;
    setStarted(true);
    setStatus(admin.role === "city_manager" ? "pending_cm" : "pending_td");
  }, [admin, started]);
  useEffect(() => {
    if (!admin || !ROLES.includes(admin.role) || !started) return;
    setData(null);
    setSel(new Set());
    fetchUsageReviews(status, ward, query)
      .then(setData)
      .catch((e) => setError(e instanceof Error ? e.message : "Could not load."));
  }, [admin, status, ward, query, reload, started]);

  if (!admin) return null;
  if (!ROLES.includes(admin.role))
    return (
      <div className="min-h-screen bg-slate-50">
        <AdminHeader admin={admin} />
        <p className="mx-auto max-w-4xl px-4 py-10 text-slate-600">This page is not available for your login.</p>
      </div>
    );

  const isTd = admin.role === "tax_daroga";
  const isCm = admin.role === "city_manager";
  const canAct = (isTd && status === "pending_td") || (isCm && status === "pending_cm");
  const list = data?.reviews ?? [];
  const factors = new Map((data?.usageTypes ?? []).map((u) => [u.name, u.factor]));
  const factor = (u: string | null) => (u && factors.has(u) ? String(factors.get(u)) : "-");
  const done = (m: string) => {
    setMsg(m);
    setRemarks("");
    setReload((n) => n + 1);
  };
  async function act(kind: "change" | "no_change" | "approve" | "send_back") {
    setBusy(true);
    setError(null);
    try {
      const ids = [...sel];
      if (kind === "change" || kind === "no_change") {
        const r = await tdDecide(ids, kind, null, remarks);
        done(kind === "change" ? `${r.done} sent to the City Manager for final approval.` : `${r.done} marked as no change needed.`);
      } else {
        const r = await cmDecide(ids, kind === "approve", remarks);
        done(
          kind === "approve"
            ? `${r.done} approved - usage types changed and tax recalculated.` +
                (r.failed.length ? ` Not recalculated: ${r.failed.map((f) => `${f.holdingNo} (${f.error})`).join("; ")}` : "")
            : `${r.done} sent back to the Tax Daroga.`,
        );
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-h-screen bg-slate-50">
      <AdminHeader admin={admin} />
      <main className="mx-auto max-w-5xl space-y-4 px-4 py-8">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Usage Type Review</h1>
          <p className="mt-1 text-sm text-slate-600">
            Floors whose usage type may have to change under the revised types (Dec 2026), found by their built-up area: shop below 500 sq
            ft; shops above 500 sq ft and godowns of 1000-3000 sq ft; godowns above 3000 sq ft. The area cannot tell a shop from a
            restaurant or a godown from a workshop - check each one. The Tax Daroga approves the change (or another type, or no change); the
            City Manager gives the final approval, and then the floor&apos;s type is changed and the holding&apos;s tax recalculated.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {TABS.map(([s, l]) => (
            <button
              key={s}
              onClick={() => {
                setStatus(s);
                setMsg(null);
              }}
              className={`rounded-md px-3 py-1.5 text-xs font-semibold ${status === s ? "bg-slate-800 text-white" : "border border-slate-300 bg-white text-slate-600"}`}
            >
              {l}
              {data?.counts[s] ? (
                <span
                  className={`ml-1.5 rounded-full px-1.5 ${s === "pending_td" || s === "pending_cm" ? "bg-red-600 text-white" : "bg-slate-200 text-slate-700"}`}
                >
                  {data.counts[s]}
                </span>
              ) : null}
            </button>
          ))}
        </div>
        <form
          className="flex flex-wrap gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            setQuery(q);
          }}
        >
          <input value={ward} onChange={(e) => setWard(e.target.value)} placeholder="Ward" aria-label="Ward" className={`${input} w-24`} />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Holding no or owner"
            aria-label="Search"
            className={`${input} w-64`}
          />
          <button className={`${btn} border border-slate-300 bg-white`}>
            <Search className="h-4 w-4" /> Search
          </button>
        </form>
        {msg && <p className="rounded-md border border-green-200 bg-green-50 p-2 text-sm text-green-800">{msg}</p>}
        {error && (
          <p role="alert" className="text-sm text-red-700">
            {error}
          </p>
        )}
        {canAct && list.length > 0 && (
          <div className="sticky top-0 z-10 flex flex-wrap items-center gap-2 rounded-md border border-slate-200 bg-white p-2 text-sm shadow-sm">
            <label className="flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={sel.size === list.length}
                onChange={(e) => setSel(e.target.checked ? new Set(list.map((r) => r.id)) : new Set())}
              />
              Select all shown ({list.length})
            </label>
            <input
              value={remarks}
              onChange={(e) => setRemarks(e.target.value)}
              placeholder={isCm ? "Remarks (needed to send back)" : "Remarks (optional)"}
              className={`${input} min-w-60 flex-1 py-1.5`}
            />
            {isTd ? (
              <>
                <button className={`${btn} bg-green-600 text-white`} disabled={busy || !sel.size} onClick={() => act("change")}>
                  <CheckCircle2 className="h-4 w-4" /> Approve suggested change {sel.size || ""}
                </button>
                <button className={`${btn} border border-slate-300`} disabled={busy || !sel.size} onClick={() => act("no_change")}>
                  <XCircle className="h-4 w-4" /> No change {sel.size || ""}
                </button>
              </>
            ) : (
              <>
                <button className={`${btn} bg-green-600 text-white`} disabled={busy || !sel.size} onClick={() => act("approve")}>
                  {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />} Final approval{" "}
                  {sel.size || ""}
                </button>
                <button
                  className={`${btn} border border-red-300 text-red-700`}
                  disabled={busy || !sel.size || remarks.trim().length < 3}
                  onClick={() => act("send_back")}
                >
                  <RotateCcw className="h-4 w-4" /> Send back to Tax Daroga {sel.size || ""}
                </button>
              </>
            )}
          </div>
        )}
        {!data ? (
          <Loader2 className="h-5 w-5 animate-spin text-slate-400" />
        ) : list.length === 0 ? (
          <p className="rounded-xl border border-slate-200 bg-white p-6 text-center text-sm text-slate-400">Nothing here.</p>
        ) : (
          list.map((r) => (
            <Row
              key={r.id}
              r={r}
              factor={factor}
              selectable={canAct}
              selected={sel.has(r.id)}
              onSelect={(v) =>
                setSel((s) => {
                  const n = new Set(s);
                  if (v) n.add(r.id);
                  else n.delete(r.id);
                  return n;
                })
              }
              canPickOther={isTd && status === "pending_td"}
              usageTypes={data.usageTypes}
              onDone={done}
            />
          ))
        )}
      </main>
    </div>
  );
}
