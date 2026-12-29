"use client";

import { useEffect, useState } from "react";
import { Download, Loader2, TrendingDown, TrendingUp } from "lucide-react";
import { AdminHeader } from "@/components/admin-header";
import { useAdminGuard } from "@/lib/use-admin-guard";
import { downloadTaxChange, fetchTaxChange, type TaxChangeRow, type TaxChangeSummary } from "@/lib/tax-change-api";

const ROLES = ["commissioner", "deputy_commissioner", "city_manager", "tax_daroga"];
const inr = (n: number) =>
  `${n < 0 ? "−" : ""}₹${Math.abs(n).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const n = (x: number) => x.toLocaleString("en-IN");

function Card({ title, holdings, value, sub, tone }: { title: string; holdings: number; value: string; sub: string; tone: string }) {
  return (
    <div className={`rounded-xl border p-4 ${tone}`}>
      <p className="text-xs font-semibold uppercase">{title}</p>
      <p className="mt-1 text-2xl font-bold">
        {n(holdings)} {holdings === 1 ? "holding" : "holdings"}
      </p>
      <p className="text-lg font-semibold">{value}</p>
      <p className="mt-1 text-xs opacity-80">{sub}</p>
    </div>
  );
}

function Top({ title, rows }: { title: string; rows: TaxChangeRow[] }) {
  if (!rows.length) return null;
  return (
    <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
      <p className="px-3 pt-3 text-sm font-semibold">{title}</p>
      <table className="w-full text-sm">
        <thead className="text-xs uppercase text-slate-500">
          <tr>
            <th className="px-3 py-2 text-left">Holding</th>
            <th className="px-3 py-2 text-left">Owner</th>
            <th className="px-3 py-2 text-left">Ward</th>
            <th className="px-3 py-2 text-right">Old tax</th>
            <th className="px-3 py-2 text-right">Now</th>
            <th className="px-3 py-2 text-right">Change</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.holding_no} className="border-t border-slate-100" title={r.usage_types ?? ""}>
              <td className="whitespace-nowrap px-3 py-1.5 font-mono">{r.holding_no}</td>
              <td className="px-3 py-1.5">{r.owner_name}</td>
              <td className="px-3 py-1.5">{r.ward ?? "-"}</td>
              <td className="px-3 py-1.5 text-right tabular-nums">{inr(r.old_tax ?? 0)}</td>
              <td className="px-3 py-1.5 text-right tabular-nums">{inr(r.new_tax)}</td>
              <td
                className={`px-3 py-1.5 text-right font-semibold tabular-nums ${(r.change ?? 0) > 0 ? "text-red-700" : "text-green-700"}`}
              >
                {(r.change ?? 0) > 0 ? "+" : ""}
                {inr(r.change ?? 0)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function TaxChangeReportPage() {
  const admin = useAdminGuard();
  const [ward, setWard] = useState("");
  const [applied, setApplied] = useState("");
  const [data, setData] = useState<TaxChangeSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false);

  useEffect(() => {
    if (!admin || !ROLES.includes(admin.role)) return;
    setData(null);
    fetchTaxChange(applied)
      .then(setData)
      .catch((e) => setError(e instanceof Error ? e.message : "Could not load."));
  }, [admin, applied]);

  if (!admin) return null;
  if (!ROLES.includes(admin.role))
    return (
      <div className="min-h-screen bg-slate-50">
        <AdminHeader admin={admin} />
        <p className="mx-auto max-w-4xl px-4 py-10 text-slate-600">This page is not available for your login.</p>
      </div>
    );
  const t = data?.total;
  const net = t ? t.increased.change + t.reduced.change : 0;

  return (
    <div className="min-h-screen bg-slate-50">
      <AdminHeader admin={admin} />
      <main className="mx-auto max-w-6xl space-y-4 px-4 py-8">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Tax Now vs Old Data</h1>
          <p className="mt-1 text-sm text-slate-600">
            Each holding&apos;s annual tax now (current floors, rates and factors) against the old system&apos;s annual tax in its imported
            tax history - the latest imported period up to {data?.lastYear ?? "last year"}. Differences under ₹1 count as unchanged.
            Holdings with no imported figure cannot be compared.
          </p>
        </div>
        <form
          className="flex flex-wrap items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            setApplied(ward.trim());
          }}
        >
          <input
            value={ward}
            onChange={(e) => setWard(e.target.value)}
            placeholder="Ward (blank = all)"
            aria-label="Ward"
            className="w-40 rounded-md border border-slate-300 px-3 py-2 text-sm"
          />
          <button className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-semibold">Show</button>
          <button
            type="button"
            disabled={downloading}
            onClick={async () => {
              setDownloading(true);
              try {
                await downloadTaxChange(applied);
              } catch (e) {
                setError(e instanceof Error ? e.message : "Download failed.");
              } finally {
                setDownloading(false);
              }
            }}
            className="ml-auto inline-flex items-center gap-1.5 rounded-md bg-nnm-blue px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
          >
            {downloading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />} Excel (every holding)
          </button>
        </form>
        {error && <p className="text-sm text-red-700">{error}</p>}
        {!data || !t ? (
          <Loader2 className="h-5 w-5 animate-spin text-slate-400" />
        ) : (
          <>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <Card
                title="Tax increased"
                holdings={t.increased.holdings}
                value={`+${inr(t.increased.change)}`}
                sub={`${inr(t.increased.oldTax)} → ${inr(t.increased.newTax)} a year`}
                tone="border-red-200 bg-red-50 text-red-900"
              />
              <Card
                title="Tax reduced"
                holdings={t.reduced.holdings}
                value={inr(t.reduced.change)}
                sub={`${inr(t.reduced.oldTax)} → ${inr(t.reduced.newTax)} a year`}
                tone="border-green-200 bg-green-50 text-green-900"
              />
              <Card
                title="Unchanged"
                holdings={t.unchanged.holdings}
                value={inr(t.unchanged.newTax)}
                sub="annual tax of these holdings"
                tone="border-slate-200 bg-white text-slate-800"
              />
              <Card
                title="No old figure"
                holdings={t.no_old_figure.holdings}
                value={inr(t.no_old_figure.newTax)}
                sub="annual tax now - not in the imported data"
                tone="border-amber-200 bg-amber-50 text-amber-900"
              />
            </div>
            <p className="flex items-center gap-1.5 text-sm font-semibold">
              {net >= 0 ? <TrendingUp className="h-4 w-4 text-red-700" /> : <TrendingDown className="h-4 w-4 text-green-700" />}
              Net change on the {n(t.increased.holdings + t.reduced.holdings + t.unchanged.holdings)} holdings compared:{" "}
              {net >= 0 ? "+" : ""}
              {inr(net)} a year ({inr(t.increased.oldTax + t.reduced.oldTax + t.unchanged.oldTax)} →{" "}
              {inr(t.increased.newTax + t.reduced.newTax + t.unchanged.newTax)})
            </p>
            <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-xs uppercase text-slate-500">
                  <tr>
                    <th className="px-3 py-2 text-left">Ward</th>
                    <th className="px-3 py-2 text-right">Increased</th>
                    <th className="px-3 py-2 text-right">Increase</th>
                    <th className="px-3 py-2 text-right">Reduced</th>
                    <th className="px-3 py-2 text-right">Reduction</th>
                    <th className="px-3 py-2 text-right">Unchanged</th>
                    <th className="px-3 py-2 text-right">No old figure</th>
                    <th className="px-3 py-2 text-right">Net change</th>
                  </tr>
                </thead>
                <tbody>
                  {data.wards.map((w) => {
                    const wn = w.increased.change + w.reduced.change;
                    return (
                      <tr key={w.ward} className="border-t border-slate-100">
                        <td className="px-3 py-1.5 font-semibold">{w.ward}</td>
                        <td className="px-3 py-1.5 text-right tabular-nums">{n(w.increased.holdings)}</td>
                        <td className="px-3 py-1.5 text-right tabular-nums text-red-700">+{inr(w.increased.change)}</td>
                        <td className="px-3 py-1.5 text-right tabular-nums">{n(w.reduced.holdings)}</td>
                        <td className="px-3 py-1.5 text-right tabular-nums text-green-700">{inr(w.reduced.change)}</td>
                        <td className="px-3 py-1.5 text-right tabular-nums">{n(w.unchanged.holdings)}</td>
                        <td className="px-3 py-1.5 text-right tabular-nums">{n(w.no_old_figure.holdings)}</td>
                        <td
                          className={`px-3 py-1.5 text-right font-semibold tabular-nums ${wn > 0 ? "text-red-700" : wn < 0 ? "text-green-700" : ""}`}
                        >
                          {wn > 0 ? "+" : ""}
                          {inr(wn)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="grid gap-3 lg:grid-cols-2">
              <Top title="Biggest increases" rows={data.biggestIncreases} />
              <Top title="Biggest reductions" rows={data.biggestReductions} />
            </div>
          </>
        )}
      </main>
    </div>
  );
}
