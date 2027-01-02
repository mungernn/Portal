"use client";

import { useEffect, useState } from "react";
import { AlertCircle, Download, Loader2 } from "lucide-react";
import { AdminHeader } from "@/components/admin-header";
import { useAdminGuard } from "@/lib/use-admin-guard";
import {
  downloadAgencyDetails,
  downloadAgencyReport,
  fetchAgencyDetails,
  fetchAgencyReport,
  fetchReportFilterOptions,
  type AgencyDetails,
  type AgencyReport,
  type DetailRow,
  type CollectorRow,
  type DatasetReport,
  type ReportFilterOptions,
  type ReportPeriod,
  type SeriesPoint,
  type WardRow,
} from "@/lib/agency-api";

const ALLOWED = ["agency_project_manager", "commissioner", "deputy_commissioner", "city_manager", "tax_daroga", "tax_collector", "agency_operator"];
const PERIODS: { id: ReportPeriod; label: string }[] = [
  { id: "daily", label: "Daily" },
  { id: "weekly", label: "Weekly" },
  { id: "monthly", label: "Monthly" },
  { id: "annual", label: "Annual (Apr-Mar)" },
];
type Tab = "collection" | "notices" | "flags" | "ranking";

const money = (n: number) => `₹${n.toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function bucketLabel(period: ReportPeriod, bucket: string): string {
  if (period === "annual") return `FY ${bucket}`;
  const [y, m, d] = bucket.split("-");
  if (period === "monthly") return `${MONTHS[Number(m) - 1]} ${y}`;
  const day = `${d} ${MONTHS[Number(m) - 1]} ${y}`;
  return period === "weekly" ? `Week of ${day}` : day;
}

function Bar({ value, max }: { value: number; max: number }) {
  const pct = max > 0 ? Math.max(2, Math.round((value / max) * 100)) : 0;
  return (
    <div className="h-2 w-full min-w-24 rounded-full bg-slate-100">
      <div className="h-2 rounded-full bg-nnm-blue" style={{ width: value > 0 ? `${pct}%` : 0 }} />
    </div>
  );
}

function Kpi({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4">
      <div className="text-xs font-medium text-slate-500">{label}</div>
      <div className="mt-1 text-2xl font-semibold text-slate-900">{value}</div>
      {sub && <div className="mt-0.5 text-xs text-slate-400">{sub}</div>}
    </div>
  );
}

function Table({ title, head, children }: { title: string; head: string[]; children: React.ReactNode }) {
  return (
    <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
      <div className="border-b border-slate-100 px-4 py-2.5 text-sm font-semibold text-slate-800">{title}</div>
      <table className="w-full text-sm">
        <thead className="bg-slate-50 text-left text-xs text-slate-500">
          <tr>
            {head.map((h, i) => (
              <th key={h} className={`px-3 py-2 ${i > 0 ? "text-right" : ""}`}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

const Empty = ({ cols }: { cols: number }) => (
  <tr>
    <td colSpan={cols} className="px-3 py-6 text-center text-sm text-slate-400">
      Nothing in this period.
    </td>
  </tr>
);

/** Holding tax (with late fee) = amount less the solid waste user charge and other charges. */
const holdingTaxOf = (t: { amount: number; userCharge?: number; otherCharges?: number }) => t.amount - (t.userCharge ?? 0) - (t.otherCharges ?? 0);

function SeriesTable({ title, period, series, withAmount, labels, split }: { title: string; period: ReportPeriod; series: SeriesPoint[]; withAmount: boolean; labels: [string, string?]; split?: boolean }) {
  const max = Math.max(0, ...series.map((s) => (withAmount ? s.amount : s.count)));
  const showOther = !!split && series.some((s) => (s.otherCharges ?? 0) > 0);
  return (
    <Table
      title={title}
      head={[
        "Period",
        labels[0],
        ...(withAmount ? ["Amount"] : []),
        ...(split ? ["Holding tax", "User charge", ...(showOther ? ["Other charges"] : [])] : []),
        ...(labels[1] ? [labels[1]] : []),
        "",
      ]}
    >
      {series.map((s) => (
        <tr key={s.bucket} className="border-t border-slate-100">
          <td className="px-3 py-2">{bucketLabel(period, s.bucket)}</td>
          <td className="px-3 py-2 text-right">{s.count.toLocaleString("en-IN")}</td>
          {withAmount && <td className="px-3 py-2 text-right">{money(s.amount)}</td>}
          {split && <td className="px-3 py-2 text-right">{money(holdingTaxOf(s))}</td>}
          {split && <td className="px-3 py-2 text-right">{money(s.userCharge ?? 0)}</td>}
          {showOther && <td className="px-3 py-2 text-right">{money(s.otherCharges ?? 0)}</td>}
          {labels[1] && <td className="px-3 py-2 text-right">{s.count2.toLocaleString("en-IN")}</td>}
          <td className="w-40 px-3 py-2">
            <Bar value={withAmount ? s.amount : s.count} max={max} />
          </td>
        </tr>
      ))}
      {series.length === 0 && <Empty cols={split ? 8 : 5} />}
    </Table>
  );
}

function WardTable({ title, rows, withAmount, labels, sort }: { title: string; rows: WardRow[]; withAmount: boolean; labels: [string, string?]; sort: "amount" | "count" | "ward" }) {
  const sorted = [...rows].sort((a, b) => (sort === "ward" ? 0 : sort === "amount" ? b.amount - a.amount : b.count - a.count));
  const max = Math.max(0, ...sorted.map((r) => (withAmount ? r.amount : r.count)));
  return (
    <Table title={title} head={["Ward", labels[0], ...(withAmount ? ["Amount"] : []), ...(labels[1] ? [labels[1]] : []), ""]}>
      {sorted.map((r) => (
        <tr key={r.ward} className="border-t border-slate-100">
          <td className="px-3 py-2 font-medium">{r.ward}</td>
          <td className="px-3 py-2 text-right">{r.count.toLocaleString("en-IN")}</td>
          {withAmount && <td className="px-3 py-2 text-right">{money(r.amount)}</td>}
          {labels[1] && <td className="px-3 py-2 text-right">{r.count2.toLocaleString("en-IN")}</td>}
          <td className="w-40 px-3 py-2">
            <Bar value={withAmount ? r.amount : r.count} max={max} />
          </td>
        </tr>
      ))}
      {sorted.length === 0 && <Empty cols={5} />}
    </Table>
  );
}

function CollectorTable({ title, rows, withAmount, label }: { title: string; rows: CollectorRow[]; withAmount: boolean; label: string }) {
  const sorted = [...rows].sort((a, b) => (withAmount ? b.amount - a.amount : b.count - a.count));
  const max = Math.max(0, ...sorted.map((r) => (withAmount ? r.amount : r.count)));
  return (
    <Table title={title} head={["Tax Collector", label, ...(withAmount ? ["Amount"] : []), ""]}>
      {sorted.map((r) => (
        <tr key={r.username ?? "none"} className="border-t border-slate-100">
          <td className="px-3 py-2 font-medium">{r.name}</td>
          <td className="px-3 py-2 text-right">{r.count.toLocaleString("en-IN")}</td>
          {withAmount && <td className="px-3 py-2 text-right">{money(r.amount)}</td>}
          <td className="w-40 px-3 py-2">
            <Bar value={withAmount ? r.amount : r.count} max={max} />
          </td>
        </tr>
      ))}
      {sorted.length === 0 && <Empty cols={4} />}
    </Table>
  );
}

function Ranking({ title, rows }: { title: string; rows: { name: string; amount: number; count: number }[] }) {
  return (
    <Table title={title} head={["#", "Name", "Collected", "Receipts"]}>
      {rows.map((r, i) => (
        <tr key={r.name} className="border-t border-slate-100">
          <td className="px-3 py-2 text-slate-400">{i + 1}</td>
          <td className="px-3 py-2 font-medium">{r.name}</td>
          <td className="px-3 py-2 text-right">{money(r.amount)}</td>
          <td className="px-3 py-2 text-right">{r.count.toLocaleString("en-IN")}</td>
        </tr>
      ))}
      {rows.length === 0 && <Empty cols={4} />}
    </Table>
  );
}

function FlagBlock({ title, data, count2Label, period }: { title: string; data: DatasetReport; count2Label?: string; period: ReportPeriod }) {
  return (
    <section className="space-y-3">
      <h2 className="text-base font-semibold text-slate-900">
        {title} <span className="ml-1 text-sm font-normal text-slate-500">{data.total.count.toLocaleString("en-IN")} total{count2Label ? `, ${data.total.count2.toLocaleString("en-IN")} ${count2Label}` : ""}</span>
      </h2>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <SeriesTable title="By period" period={period} series={data.series} withAmount={false} labels={["Count"]} />
        <WardTable title="By ward" rows={data.byWard} withAmount={false} labels={["Count"]} sort="count" />
        <CollectorTable title="By Tax Collector" rows={data.byCollector} withAmount={false} label="Count" />
      </div>
      {data.byType && data.byType.length > 0 && (
        <p className="text-xs text-slate-500">
          By type: {data.byType.map((t) => `${t.type.replace(/_/g, " ")} ${t.count}`).join(" · ")}
        </p>
      )}
    </section>
  );
}

type Breakdown = NonNullable<AgencyReport["collection"]["breakdown"]>;

/**
 * Collection in one table: ward, Tax Collector, payment mode, receipts and amount - with a filter on each of the three
 * (Dec 2026, in place of the separate ward / collector / mode tables).
 */
function CollectionTable({ rows }: { rows: Breakdown }) {
  const [fWard, setFWard] = useState("");
  const [fColl, setFColl] = useState("");
  const [fMode, setFMode] = useState("");
  const uniq = (xs: string[]) => [...new Set(xs)];
  const wards = uniq(rows.map((r) => r.ward)).sort((a, b) => (Number(a) || 1e9) - (Number(b) || 1e9) || a.localeCompare(b));
  const colls = uniq(rows.map((r) => r.collectorName)).sort((a, b) => a.localeCompare(b));
  const modes = uniq(rows.map((r) => r.mode)).sort((a, b) => a.localeCompare(b));
  const shown = rows.filter((r) => (!fWard || r.ward === fWard) && (!fColl || r.collectorName === fColl) && (!fMode || r.mode === fMode));
  const total = shown.reduce(
    (t, r) => ({
      count: t.count + r.count,
      amount: t.amount + r.amount,
      userCharge: t.userCharge + (r.userCharge ?? 0),
      otherCharges: t.otherCharges + (r.otherCharges ?? 0),
    }),
    { count: 0, amount: 0, userCharge: 0, otherCharges: 0 },
  );
  const showOther = shown.some((r) => (r.otherCharges ?? 0) > 0);
  const max = Math.max(0, ...shown.map((r) => r.amount));
  const sel = "mt-1 block rounded-md border border-slate-300 px-2 py-1.5 text-sm";
  return (
    <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
      <div className="flex flex-wrap items-end gap-3 border-b border-slate-100 px-4 py-3">
        <h3 className="mr-auto text-sm font-semibold text-slate-800">Collection - ward, Tax Collector and payment mode</h3>
        <label className="text-xs font-medium text-slate-500">
          Ward
          <select value={fWard} onChange={(e) => setFWard(e.target.value)} className={sel}>
            <option value="">All</option>
            {wards.map((w) => (
              <option key={w} value={w}>
                {w === "(no ward)" ? w : `Ward ${w}`}
              </option>
            ))}
          </select>
        </label>
        <label className="text-xs font-medium text-slate-500">
          Tax Collector
          <select value={fColl} onChange={(e) => setFColl(e.target.value)} className={sel}>
            <option value="">All</option>
            {colls.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </label>
        <label className="text-xs font-medium text-slate-500">
          Payment mode
          <select value={fMode} onChange={(e) => setFMode(e.target.value)} className={sel}>
            <option value="">All</option>
            {modes.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
        </label>
        {(fWard || fColl || fMode) && (
          <button
            type="button"
            onClick={() => {
              setFWard("");
              setFColl("");
              setFMode("");
            }}
            className="rounded-md border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-600"
          >
            Clear filters
          </button>
        )}
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-xs uppercase text-slate-500">
            <tr>
              <th className="px-3 py-2 text-left">Ward</th>
              <th className="px-3 py-2 text-left">Tax Collector</th>
              <th className="px-3 py-2 text-left">Payment mode</th>
              <th className="px-3 py-2 text-right">Receipts</th>
              <th className="px-3 py-2 text-right">Amount</th>
              <th className="px-3 py-2 text-right">Holding tax</th>
              <th className="px-3 py-2 text-right">User charge</th>
              {showOther && <th className="px-3 py-2 text-right">Other charges</th>}
              <th className="w-40 px-3 py-2"></th>
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => (
              <tr key={`${r.ward}|${r.collectorUsername ?? r.collectorName}|${r.mode}`} className="border-t border-slate-100">
                <td className="px-3 py-2">{r.ward === "(no ward)" ? r.ward : `Ward ${r.ward}`}</td>
                <td className="px-3 py-2 font-medium">{r.collectorName}</td>
                <td className="px-3 py-2">{r.mode}</td>
                <td className="px-3 py-2 text-right">{r.count.toLocaleString("en-IN")}</td>
                <td className="px-3 py-2 text-right">{money(r.amount)}</td>
                <td className="px-3 py-2 text-right">{money(holdingTaxOf(r))}</td>
                <td className="px-3 py-2 text-right">{money(r.userCharge ?? 0)}</td>
                {showOther && <td className="px-3 py-2 text-right">{money(r.otherCharges ?? 0)}</td>}
                <td className="w-40 px-3 py-2">
                  <Bar value={r.amount} max={max} />
                </td>
              </tr>
            ))}
            {shown.length === 0 && <Empty cols={showOther ? 9 : 8} />}
          </tbody>
          {shown.length > 0 && (
            <tfoot>
              <tr className="border-t-2 border-slate-200 bg-slate-50 font-semibold">
                <td className="px-3 py-2" colSpan={3}>
                  Total ({shown.length} row{shown.length === 1 ? "" : "s"})
                </td>
                <td className="px-3 py-2 text-right">{total.count.toLocaleString("en-IN")}</td>
                <td className="px-3 py-2 text-right">{money(total.amount)}</td>
                <td className="px-3 py-2 text-right">{money(holdingTaxOf(total))}</td>
                <td className="px-3 py-2 text-right">{money(total.userCharge)}</td>
                {showOther && <td className="px-3 py-2 text-right">{money(total.otherCharges)}</td>}
                <td />
              </tr>
            </tfoot>
          )}
        </table>
      </div>
    </div>
  );
}

const PAGE_SIZE = 50;

/** An item-wise list (one row per receipt / notice / copy ...) with a filter on each of the given columns, a search box and pages. */
function DetailTable({ title, rows, filterCols, amountCol, cut, limit }: { title: string; rows: DetailRow[]; filterCols: string[]; amountCol?: string; cut: boolean; limit: number }) {
  const [filters, setFilters] = useState<Record<string, string>>({});
  const [q, setQ] = useState("");
  const [page, setPage] = useState(0);
  const cols = rows.length ? Object.keys(rows[0]!) : [];
  const text = (v: string | number | null | undefined) => (v === null || v === undefined ? "" : String(v));
  const needle = q.trim().toLowerCase();
  const shown = rows.filter(
    (r) => filterCols.every((c) => !filters[c] || text(r[c]) === filters[c]) && (!needle || cols.some((c) => text(r[c]).toLowerCase().includes(needle))),
  );
  const pages = Math.max(1, Math.ceil(shown.length / PAGE_SIZE));
  const pg = Math.min(page, pages - 1);
  const amount = amountCol ? shown.reduce((t, r) => t + (Number(r[amountCol]) || 0), 0) : 0;
  const options = (c: string) =>
    [...new Set(rows.map((r) => text(r[c])))].sort((a, b) => (Number(a) || 1e9) - (Number(b) || 1e9) || a.localeCompare(b));
  const sel = "mt-1 block max-w-[14rem] rounded-md border border-slate-300 px-2 py-1.5 text-sm";
  const set = (c: string, v: string) => {
    setFilters((f) => ({ ...f, [c]: v }));
    setPage(0);
  };
  const cell = (c: string, v: string | number | null) => (typeof v === "number" && c.endsWith("(Rs)") ? money(v) : text(v));
  return (
    <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
      <div className="flex flex-wrap items-end gap-3 border-b border-slate-100 px-4 py-3">
        <h3 className="mr-auto text-sm font-semibold text-slate-800">{title}</h3>
        {filterCols.map((c) => (
          <label key={c} className="text-xs font-medium text-slate-500">
            {c}
            <select value={filters[c] ?? ""} onChange={(e) => set(c, e.target.value)} className={sel}>
              <option value="">All</option>
              {options(c).map((o) => (
                <option key={o} value={o}>
                  {o || "(blank)"}
                </option>
              ))}
            </select>
          </label>
        ))}
        <label className="text-xs font-medium text-slate-500">
          Search
          <input
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setPage(0);
            }}
            placeholder="Receipt, holding, owner…"
            className="mt-1 block w-44 rounded-md border border-slate-300 px-2 py-1.5 text-sm"
          />
        </label>
        {(Object.values(filters).some(Boolean) || q) && (
          <button
            type="button"
            onClick={() => {
              setFilters({});
              setQ("");
              setPage(0);
            }}
            className="rounded-md border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-600"
          >
            Clear filters
          </button>
        )}
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-xs uppercase text-slate-500">
            <tr>
              {cols.map((c) => (
                <th key={c} className={`whitespace-nowrap px-3 py-2 ${c.endsWith("(Rs)") ? "text-right" : "text-left"}`}>
                  {c}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.slice(pg * PAGE_SIZE, (pg + 1) * PAGE_SIZE).map((r, i) => (
              <tr key={i} className="border-t border-slate-100">
                {cols.map((c) => (
                  <td key={c} className={`whitespace-nowrap px-3 py-1.5 ${c.endsWith("(Rs)") ? "text-right" : ""}`}>
                    {cell(c, r[c] ?? null)}
                  </td>
                ))}
              </tr>
            ))}
            {shown.length === 0 && <Empty cols={Math.max(cols.length, 1)} />}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-center gap-3 border-t border-slate-100 bg-slate-50 px-4 py-2 text-sm">
        <span className="font-semibold">
          {shown.length.toLocaleString("en-IN")} row{shown.length === 1 ? "" : "s"}
          {amountCol ? ` · ${money(amount)}` : ""}
        </span>
        {cut && <span className="text-xs text-amber-700">Only the first {limit.toLocaleString("en-IN")} are shown here - use &quot;Excel: each transaction&quot; for all.</span>}
        {pages > 1 && (
          <span className="ml-auto flex items-center gap-2">
            <button type="button" disabled={pg === 0} onClick={() => setPage(pg - 1)} className="rounded border border-slate-300 px-2 py-0.5 disabled:opacity-40">
              Previous
            </button>
            Page {pg + 1} of {pages}
            <button type="button" disabled={pg >= pages - 1} onClick={() => setPage(pg + 1)} className="rounded border border-slate-300 px-2 py-0.5 disabled:opacity-40">
              Next
            </button>
          </span>
        )}
      </div>
    </div>
  );
}

export default function AgencyReportsPage() {
  const admin = useAdminGuard();
  const [options, setOptions] = useState<ReportFilterOptions | null>(null);
  const [period, setPeriod] = useState<ReportPeriod>("daily");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [ward, setWard] = useState("");
  const [collector, setCollector] = useState("");
  const [tab, setTab] = useState<Tab>("collection");
  const [report, setReport] = useState<AgencyReport | null>(null);
  const [details, setDetails] = useState<AgencyDetails | null>(null);
  const [loading, setLoading] = useState(false);
  const [downloading, setDownloading] = useState<"summary" | "details" | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function load(next?: { period?: ReportPeriod; from?: string; to?: string }) {
    setLoading(true);
    setError(null);
    try {
      const p = next?.period ?? period;
      const q = { period: p, from: (next?.from ?? from) || undefined, to: (next?.to ?? to) || undefined, ward: ward || undefined, collector: collector || undefined };
      const [r, d] = await Promise.all([fetchAgencyReport(q), fetchAgencyDetails(q)]);
      setReport(r);
      setDetails(d);
      setFrom(r.filters.from);
      setTo(r.filters.to);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load the report.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (!admin || !ALLOWED.includes(admin.role)) return;
    fetchReportFilterOptions().then(setOptions).catch((err) => setError(err instanceof Error ? err.message : "Could not load the filters."));
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- first load only
  }, [admin]);

  if (!admin) return <div className="flex min-h-screen items-center justify-center text-sm text-slate-400">Loading…</div>;
  if (!ALLOWED.includes(admin.role)) {
    return (
      <div className="min-h-screen bg-slate-50">
        <AdminHeader admin={admin} />
        <main className="mx-auto max-w-2xl px-6 py-10">
          <div role="alert" className="flex items-center gap-2 rounded-md border border-red-200 bg-red-50 p-4 text-sm text-red-700">
            <AlertCircle className="h-4 w-4 shrink-0" />
            You don&apos;t have access to these reports.
          </div>
        </main>
      </div>
    );
  }

  function pickPeriod(p: ReportPeriod) {
    setPeriod(p);
    setFrom("");
    setTo("");
    load({ period: p, from: "", to: "" });
  }

  async function handleDownload(kind: "summary" | "details" = "summary") {
    setDownloading(kind);
    try {
      await (kind === "details" ? downloadAgencyDetails : downloadAgencyReport)({ period, from: from || undefined, to: to || undefined, ward: ward || undefined, collector: collector || undefined });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not download the report.");
    } finally {
      setDownloading(null);
    }
  }

  const tabs: { id: Tab; label: string }[] = [
    { id: "collection", label: "Collection" },
    { id: "notices", label: "Demand notice distribution" },
    { id: "flags", label: "Resurvey, new houses & issues" },
    { id: "ranking", label: "Highest & lowest" },
  ];
  const inputClass = "rounded-md border border-slate-300 px-3 py-2 text-sm";

  return (
    <div className="min-h-screen bg-slate-50">
      <AdminHeader admin={admin} />
      <main className="mx-auto max-w-6xl space-y-5 px-6 py-8">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900">Collection &amp; Field Reports</h1>
          <p className="text-sm text-slate-500">Collection, demand notice distribution, resurvey flags, new houses and collection issues - by ward and by Tax Collector.</p>
        </div>

        <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
          <div className="flex flex-wrap gap-2">
            {PERIODS.map((p) => (
              <button
                key={p.id}
                onClick={() => pickPeriod(p.id)}
                className={`rounded-full px-4 py-1.5 text-sm font-semibold ${period === p.id ? "bg-nnm-blue text-white" : "border border-slate-300 text-slate-600 hover:bg-slate-50"}`}
              >
                {p.label}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap items-end gap-3">
            <label className="text-xs font-medium text-slate-500">
              From
              <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className={`${inputClass} mt-1 block`} />
            </label>
            <label className="text-xs font-medium text-slate-500">
              To
              <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className={`${inputClass} mt-1 block`} />
            </label>
            <label className="text-xs font-medium text-slate-500">
              Ward
              <select value={ward} onChange={(e) => setWard(e.target.value)} className={`${inputClass} mt-1 block`}>
                <option value="">All wards</option>
                {options?.wards.map((w) => (
                  <option key={w} value={w}>
                    Ward {w}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-xs font-medium text-slate-500">
              Tax Collector
              <select value={collector} onChange={(e) => setCollector(e.target.value)} className={`${inputClass} mt-1 block`}>
                <option value="">All collectors</option>
                {options?.collectors.map((c) => (
                  <option key={c.username} value={c.username}>
                    {c.name}
                    {c.code ? ` (${c.code})` : ""}
                  </option>
                ))}
              </select>
            </label>
            <button onClick={() => load()} disabled={loading} className="rounded-md bg-nnm-blue px-5 py-2 text-sm font-semibold text-white hover:bg-nnm-blue-dark disabled:opacity-60">
              {loading ? "Loading…" : "Show"}
            </button>
            <button
              onClick={() => handleDownload("summary")}
              disabled={!!downloading || loading}
              className="inline-flex items-center gap-1.5 rounded-md border border-nnm-blue px-4 py-2 text-sm font-semibold text-nnm-blue hover:bg-blue-50 disabled:opacity-60"
            >
              <Download className="h-4 w-4" />
              {downloading === "summary" ? "Preparing…" : "Excel: summary"}
            </button>
            <button
              onClick={() => handleDownload("details")}
              disabled={!!downloading || loading}
              title="One row per receipt, demand notice, notice copy, resurvey flag, new house and collection issue"
              className="inline-flex items-center gap-1.5 rounded-md border border-nnm-blue px-4 py-2 text-sm font-semibold text-nnm-blue hover:bg-blue-50 disabled:opacity-60"
            >
              <Download className="h-4 w-4" />
              {downloading === "details" ? "Preparing…" : "Excel: each transaction"}
            </button>
          </div>
          <p className="text-xs text-slate-400">Days run midnight to midnight Indian time; weeks start on Monday; the annual view is the April-March financial year.</p>
        </div>

        {error && (
          <div role="alert" className="flex items-center gap-2 rounded-md border border-red-200 bg-red-50 p-4 text-sm text-red-700">
            <AlertCircle className="h-4 w-4 shrink-0" />
            {error}
          </div>
        )}

        <div className="flex flex-wrap gap-1 border-b border-slate-200">
          {tabs.map((t) => (
            <button key={t.id} onClick={() => setTab(t.id)} className={`px-4 py-2 text-sm font-semibold ${tab === t.id ? "border-b-2 border-nnm-blue text-nnm-blue" : "text-slate-500 hover:text-slate-800"}`}>
              {t.label}
            </button>
          ))}
        </div>

        {!report ? (
          <div className="flex items-center gap-2 text-sm text-slate-400">
            <Loader2 className="h-4 w-4 animate-spin" />
            Loading…
          </div>
        ) : (
          <div className={loading ? "opacity-60" : ""}>
            {tab === "collection" && (
              <div className="space-y-4">
                <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
                  <Kpi label="Collected" value={money(report.collection.total.amount)} sub={`${report.collection.total.count.toLocaleString("en-IN")} receipts`} />
                  <Kpi label="Holding tax" value={money(holdingTaxOf(report.collection.total))} sub="with late fee, net of rebate" />
                  <Kpi
                    label="Solid waste user charge"
                    value={money(report.collection.total.userCharge ?? 0)}
                    sub={(report.collection.total.otherCharges ?? 0) > 0 ? `+ other charges ${money(report.collection.total.otherCharges ?? 0)}` : undefined}
                  />
                  <Kpi label="Wards with collection" value={String(report.collection.byWard.filter((w) => w.count > 0).length)} sub={`of ${report.collection.byWard.length}`} />
                  <Kpi label="Collectors with collection" value={String(report.collection.byCollector.filter((c) => c.count > 0 && c.username).length)} />
                </div>
                <SeriesTable title="Collection by period" period={report.filters.period} series={report.collection.series} withAmount split labels={["Receipts"]} />
                {details && (
                  <DetailTable
                    key={`c-${details.collection.length}-${report.filters.from}-${report.filters.to}`}
                    title="Collection - each receipt"
                    rows={details.collection}
                    filterCols={["Ward", "Tax Collector", "Payment mode", "Paid against demand notice"]}
                    amountCol="Amount (Rs)"
                    cut={details.truncated.includes("collection")}
                    limit={details.limit}
                  />
                )}
                <CollectionTable rows={report.collection.breakdown ?? []} />
                {admin.role === "tax_collector" && (
                  <p className="text-xs text-slate-500">You see only the collection made by you, in the wards assigned to you now or earlier.</p>
                )}
                <p className="text-xs text-slate-400">Payments recorded without a Tax Collector code appear as &quot;Not attributed to a collector&quot;. Cancelled receipts are not counted.</p>
              </div>
            )}

            {tab === "notices" && (
              <div className="space-y-4">
                <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                  <Kpi label="Notices generated" value={report.noticesGenerated.total.count.toLocaleString("en-IN")} sub={money(report.noticesGenerated.total.amount)} />
                  <Kpi
                    label="Delivered (signed copy uploaded)"
                    value={report.noticesGenerated.total.count2.toLocaleString("en-IN")}
                    sub={report.noticesGenerated.total.count > 0 ? `${Math.round((report.noticesGenerated.total.count2 / report.noticesGenerated.total.count) * 100)}% of generated` : undefined}
                  />
                  <Kpi label="Not yet delivered" value={(report.noticesGenerated.total.count - report.noticesGenerated.total.count2).toLocaleString("en-IN")} />
                  <Kpi label="Signed copies uploaded" value={report.receivingCopies.total.count.toLocaleString("en-IN")} sub="in this period" />
                </div>
                <SeriesTable title="Notices generated by period" period={report.filters.period} series={report.noticesGenerated.series} withAmount labels={["Notices", "Delivered"]} />
                <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                  <WardTable title="Notices by ward" rows={report.noticesGenerated.byWard} withAmount={false} labels={["Generated", "Delivered"]} sort="count" />
                  <CollectorTable title="Signed copies uploaded by Tax Collector" rows={report.receivingCopies.byCollector} withAmount={false} label="Copies" />
                </div>
                {details && (
                  <>
                    <DetailTable
                      key={`n-${details.noticesGenerated.length}-${report.filters.from}-${report.filters.to}`}
                      title="Demand notices - each notice"
                      rows={details.noticesGenerated}
                      filterCols={["Ward", "Delivered (copy uploaded)", "Paid"]}
                      amountCol="Amount demanded (Rs)"
                      cut={details.truncated.includes("noticesGenerated")}
                      limit={details.limit}
                    />
                    <DetailTable
                      key={`r-${details.receivingCopies.length}-${report.filters.from}-${report.filters.to}`}
                      title="Notice distribution - each signed copy uploaded"
                      rows={details.receivingCopies}
                      filterCols={["Ward", "Uploaded by"]}
                      cut={details.truncated.includes("receivingCopies")}
                      limit={details.limit}
                    />
                  </>
                )}
                <p className="text-xs text-slate-400">A notice counts as delivered once a Tax Collector has uploaded at least one signed receiving copy for it. The collector filter applies to the signed copies only.</p>
              </div>
            )}

            {tab === "flags" && (
              <div className="space-y-8">
                <FlagBlock title="Holdings flagged for resurvey" data={report.resurveyFlags} count2Label="still open" period={report.filters.period} />
                <FlagBlock title="New houses flagged for survey" data={report.newHouses} period={report.filters.period} />
                <FlagBlock title="Collection issues raised" data={report.collectionIssues} period={report.filters.period} />
                {details && (
                  <>
                    <DetailTable
                      key={`f-${details.resurveyFlags.length}-${report.filters.from}-${report.filters.to}`}
                      title="Resurvey flags - each holding"
                      rows={details.resurveyFlags}
                      filterCols={["Ward", "Flagged by", "Status"]}
                      cut={details.truncated.includes("resurveyFlags")}
                      limit={details.limit}
                    />
                    <DetailTable
                      key={`h-${details.newHouses.length}-${report.filters.from}-${report.filters.to}`}
                      title="New houses - each house"
                      rows={details.newHouses}
                      filterCols={["Ward", "Recorded by", "Status"]}
                      cut={details.truncated.includes("newHouses")}
                      limit={details.limit}
                    />
                    <DetailTable
                      key={`i-${details.collectionIssues.length}-${report.filters.from}-${report.filters.to}`}
                      title="Collection issues - each issue"
                      rows={details.collectionIssues}
                      filterCols={["Ward", "Issue", "Reported by", "Status"]}
                      cut={details.truncated.includes("collectionIssues")}
                      limit={details.limit}
                    />
                  </>
                )}
              </div>
            )}

            {tab === "ranking" && (
              <div className="space-y-4">
                <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                  <Ranking title="Highest collection - wards" rows={report.ranking.highestWards.map((w) => ({ name: `Ward ${w.ward}`, amount: w.amount, count: w.count }))} />
                  <Ranking title="Lowest collection - wards" rows={report.ranking.lowestWards.map((w) => ({ name: `Ward ${w.ward}`, amount: w.amount, count: w.count }))} />
                  <Ranking title="Highest collection - Tax Collectors" rows={report.ranking.highestCollectors.map((c) => ({ name: c.name, amount: c.amount, count: c.count }))} />
                  <Ranking title="Lowest collection - Tax Collectors" rows={report.ranking.lowestCollectors.map((c) => ({ name: c.name, amount: c.amount, count: c.count }))} />
                </div>
                <p className="text-xs text-slate-400">Based on the period and filters above. Wards and collectors with no collection are included, so the lowest list shows them.</p>
              </div>
            )}
          </div>
        )}
      </main>
    </div>
  );
}
