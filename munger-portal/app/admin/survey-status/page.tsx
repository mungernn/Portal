"use client";

import { Fragment, useEffect, useState } from "react";
import Link from "next/link";
import { AlertCircle, Loader2, X } from "lucide-react";
import { AdminHeader } from "@/components/admin-header";
import { useAdminGuard } from "@/lib/use-admin-guard";
import {
  fetchSurveyStatus,
  fetchSurveyStatusList,
  type SurveyKind,
  type SurveyStage,
  type SurveyStatusBlock,
  type SurveyStatusItem,
} from "@/lib/survey-field-api";

const ROLES = ["commissioner", "deputy_commissioner", "city_manager", "tax_daroga"];

const COLS: { key: SurveyStage; label: string; tone: string }[] = [
  { key: "surveyor", label: "To survey (with surveyor)", tone: "text-red-700" },
  { key: "sent_back", label: "Sent back to surveyor", tone: "text-red-700" },
  { key: "operator", label: "With counter operator", tone: "text-amber-700" },
  { key: "tax_daroga", label: "With Tax Daroga", tone: "text-amber-700" },
  { key: "city_manager", label: "With City Manager", tone: "text-amber-700" },
  { key: "deputy_commissioner", label: "With DMC", tone: "text-amber-700" },
  { key: "commissioner", label: "With Commissioner", tone: "text-amber-700" },
  { key: "other", label: "Other desk", tone: "text-slate-700" },
  { key: "done", label: "Done", tone: "text-green-700" },
];
const KINDS: { key: SurveyKind; title: string; doneNote: string }[] = [
  { key: "worklist", title: "Property Survey Worklist", doneNote: "Done = survey approved." },
  { key: "mig", title: "Old MIG holdings", doneNote: "Done = finalized with an MNN- number." },
];
const PENDING: SurveyStage[] = [
  "surveyor",
  "sent_back",
  "operator",
  "tax_daroga",
  "city_manager",
  "deputy_commissioner",
  "commissioner",
  "other",
];

const daysSince = (d: string | null | undefined) => {
  if (!d) return null;
  const n = Math.floor((Date.now() - new Date(`${d}T00:00:00+05:30`).getTime()) / 86400000);
  return n <= 0 ? "today" : `${n} day${n === 1 ? "" : "s"}`;
};

type Pick = { kind: SurveyKind; stage: SurveyStage; person?: string };

/**
 * Where every holding needing a survey stands: the Property Survey Worklist and the old MIG holdings, surveyor by
 * surveyor - still to survey, with the counter operator, with the Tax Daroga / City Manager / DMC - and the holdings
 * behind any count.
 */
export default function SurveyStatusPage() {
  const admin = useAdminGuard();
  const [data, setData] = useState<Awaited<ReturnType<typeof fetchSurveyStatus>> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pick, setPick] = useState<Pick | null>(null);
  const [list, setList] = useState<{ total: number; rows: SurveyStatusItem[] } | null>(null);

  useEffect(() => {
    if (!admin || !ROLES.includes(admin.role)) return;
    fetchSurveyStatus()
      .then(setData)
      .catch((e) => setError(e instanceof Error ? e.message : "Could not load."));
  }, [admin]);

  useEffect(() => {
    if (!pick) return;
    setList(null);
    fetchSurveyStatusList(pick.kind, pick.stage, pick.person)
      .then(setList)
      .catch((e) => setError(e instanceof Error ? e.message : "Could not load the list."));
  }, [pick]);

  if (!admin) return <div className="flex min-h-screen items-center justify-center text-sm text-slate-400">Loading…</div>;
  if (!ROLES.includes(admin.role))
    return (
      <div className="min-h-screen bg-slate-50">
        <AdminHeader admin={admin} />
        <p className="mx-auto max-w-3xl px-6 py-10 text-sm text-slate-500">
          This page is for the Commissioner, DMC, City Manager and Tax Daroga.
        </p>
      </div>
    );

  const cell = (kind: SurveyKind, stage: SurveyStage, n: number, tone: string, person?: string) =>
    n > 0 ? (
      <button
        onClick={() => setPick({ kind, stage, person })}
        className={`font-semibold underline decoration-dotted underline-offset-2 hover:decoration-solid ${tone} ${
          pick?.kind === kind && pick.stage === stage && pick.person === person ? "rounded bg-blue-100 px-1" : ""
        }`}
      >
        {n.toLocaleString("en-IN")}
      </button>
    ) : (
      <span className="text-slate-300">0</span>
    );

  const table = (kind: SurveyKind, title: string, doneNote: string, b: SurveyStatusBlock) => {
    const shown = COLS.filter((c) => !["commissioner", "other"].includes(c.key) || b.totals[c.key] > 0);
    const pending = PENDING.reduce((s, k) => s + b.totals[k], 0);
    return (
      <section key={kind} className="rounded-xl border border-slate-200 bg-white p-5">
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-lg font-semibold text-slate-900">{title}</h2>
          <p className="text-sm text-slate-600">
            Pending: <b>{pending.toLocaleString("en-IN")}</b> · Done:{" "}
            <b className="text-green-700">{b.totals.done.toLocaleString("en-IN")}</b>
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-left text-xs text-slate-500">
                <th className="py-2 pr-3">Surveyor</th>
                {shown.map((c) => (
                  <th key={c.key} className="py-2 pr-3 text-right">
                    {c.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              <tr className="border-b border-slate-200 bg-slate-50">
                <td className="py-2 pr-3 font-semibold">All</td>
                {shown.map((c) => (
                  <td key={c.key} className="py-2 pr-3 text-right">
                    {cell(kind, c.key, b.totals[c.key], c.tone)}
                    {c.key !== "done" && b.totals[c.key] > 0 && data?.oldestSince[`${kind}:${c.key}`] && (
                      <span className="block text-[11px] font-normal text-slate-500">
                        oldest {daysSince(data.oldestSince[`${kind}:${c.key}`])}
                      </span>
                    )}
                  </td>
                ))}
              </tr>
              {b.surveyors.map((s) => (
                <tr key={s.person} className="border-b border-slate-50">
                  <td className="py-2 pr-3">{s.person}</td>
                  {shown.map((c) => (
                    <td key={c.key} className="py-2 pr-3 text-right">
                      {cell(kind, c.key, s.counts[c.key], c.tone, s.person)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-xs text-slate-500">
          A holding still to be surveyed is shown against its ward&apos;s surveyor(s); once surveyed, against the surveyor who surveyed it
          (also while it is with the operator or an officer). {doneNote}
        </p>
      </section>
    );
  };

  const colLabel = (s: SurveyStage) => COLS.find((c) => c.key === s)?.label ?? s;

  return (
    <div className="min-h-screen bg-slate-50">
      <AdminHeader admin={admin} />
      <main className="mx-auto max-w-6xl space-y-6 px-6 py-10">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900">Survey Status</h1>
          <p className="text-sm text-slate-500">
            Every holding needing a survey and the desk it waits at, surveyor by surveyor. Click a number to see the holdings.{" "}
            <Link href="/admin/survey-progress" className="text-nnm-blue underline">
              Old MIG entries ward-wise →
            </Link>
          </p>
        </div>
        {error && (
          <div role="alert" className="flex items-center gap-2 rounded-md border border-red-200 bg-red-50 p-4 text-sm text-red-700">
            <AlertCircle className="h-4 w-4" /> {error}
          </div>
        )}
        {!data && !error ? <Loader2 className="h-5 w-5 animate-spin text-slate-400" /> : null}
        {data && KINDS.map((k) => <Fragment key={k.key}>{table(k.key, k.title, k.doneNote, data[k.key])}</Fragment>)}

        {pick && (
          <section className="rounded-xl border border-nnm-blue/40 bg-white p-5">
            <div className="mb-3 flex items-start justify-between gap-3">
              <h2 className="text-base font-semibold text-slate-900">
                {KINDS.find((k) => k.key === pick.kind)?.title} - {colLabel(pick.stage)}
                {pick.person ? ` - ${pick.person}` : ""}
                {list ? ` (${list.total.toLocaleString("en-IN")})` : ""}
              </h2>
              <button onClick={() => setPick(null)} aria-label="Close list" className="text-slate-400 hover:text-slate-600">
                <X className="h-5 w-5" />
              </button>
            </div>
            {!list ? (
              <Loader2 className="h-5 w-5 animate-spin text-slate-400" />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-left text-xs text-slate-500">
                      <th className="py-2 pr-3">Holding</th>
                      <th className="py-2 pr-3">Owner</th>
                      <th className="py-2 pr-3">Ward</th>
                      {!pick.person && <th className="py-2 pr-3">Surveyor</th>}
                      <th className="py-2 pr-3">{pick.stage === "done" ? "Done on" : "At this desk since"}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {list.rows.map((r, i) => (
                      <tr key={`${r.holding_no ?? r.mig_number}-${i}`} className="border-b border-slate-50">
                        <td className="py-1.5 pr-3 font-mono text-xs">{r.holding_no ?? `MIG ${r.mig_number} (not taken up)`}</td>
                        <td className="py-1.5 pr-3">{r.owner_name ?? "-"}</td>
                        <td className="py-1.5 pr-3">{r.ward ?? "-"}</td>
                        {!pick.person && <td className="py-1.5 pr-3">{r.person ?? "-"}</td>}
                        <td className="py-1.5 pr-3 text-xs text-slate-600">
                          {r.since ? `${r.since}${pick.stage !== "done" ? ` (${daysSince(r.since)})` : ""}` : "-"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {list.total > list.rows.length && <p className="mt-2 text-xs text-slate-500">Showing the first {list.rows.length}.</p>}
              </div>
            )}
          </section>
        )}
      </main>
    </div>
  );
}
