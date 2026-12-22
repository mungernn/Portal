"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertCircle, ChevronLeft, ChevronRight, Loader2, Printer, Search } from "lucide-react";
import { SurveyWardListPrint, type SurveyWardList } from "@/components/survey-ward-list";
import { OldRecordsSurveyorReport } from "@/components/old-records-surveyor-report";
import {
  fetchMigDashboard,
  fetchMigDashboardList,
  MUNG_STAGE_LABEL,
  type DashCategory,
  type DashListRow,
  type MigDashboard,
  type MungStage,
} from "@/lib/mig-records-api";

/** What a list shows: a category, and for MUNG-MIG optionally one stage. */
type Pick = { category: DashCategory; stage?: MungStage };

const CAT_LABEL: Record<DashCategory, string> = {
  mig: "MIG - approved old records, survey not started",
  mung: "MUNG-MIG - survey in progress",
  mnn: "MNN - survey completed",
};
const STAGES: MungStage[] = ["not_submitted", "tax_daroga", "city_manager", "sent_back", "other"];
const STAGE_KEY: Record<MungStage, keyof MigDashboard["totals"]["mung"]> = {
  not_submitted: "notSubmitted",
  tax_daroga: "taxDaroga",
  city_manager: "cityManager",
  other: "other",
  sent_back: "sentBack",
};
const n = (v: number) => v.toLocaleString("en-IN");
const date = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" }) : "-");
const input = "rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-nnm-blue focus:outline-none";

/**
 * Old Records dashboard: how many old holdings are MIG (not started), MUNG-MIG (in survey - at which desk) and MNN
 * (completed), ward by ward; click any number for the list of those holdings, which can be printed / downloaded.
 */
export function OldRecordsDashboard() {
  const [view, setView] = useState<"status" | "surveyors">("status");
  const [dash, setDash] = useState<MigDashboard | null>(null);
  const [pick, setPick] = useState<Pick>({ category: "mung" });
  const [ward, setWard] = useState("");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [list, setList] = useState<Awaited<ReturnType<typeof fetchMigDashboardList>> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [printList, setPrintList] = useState<SurveyWardList | null>(null);
  const [preparing, setPreparing] = useState(false);

  useEffect(() => {
    fetchMigDashboard()
      .then(setDash)
      .catch((e) => setError(e instanceof Error ? e.message : "Could not load the dashboard."));
  }, []);

  const loadList = useCallback(async () => {
    setError(null);
    setList(null);
    try {
      setList(
        await fetchMigDashboardList({
          category: pick.category,
          stage: pick.stage,
          ward: ward || undefined,
          q: q.trim() || undefined,
          page,
        }),
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load the list.");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- search runs on Enter / button
  }, [pick, ward, page]);

  useEffect(() => {
    loadList();
  }, [loadList]);

  function choose(p: Pick, w = "") {
    setPick(p);
    setWard(w);
    setPage(1);
    document.getElementById("od-list")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  const title = pick.category === "mung" && pick.stage ? `MUNG-MIG - ${MUNG_STAGE_LABEL[pick.stage]}` : CAT_LABEL[pick.category];

  const columns =
    pick.category === "mnn"
      ? ["MNN no.", "Was", "Ward", "Owner", "Old holding no.", "Old PID", "Approved on", "Approved by"]
      : pick.category === "mig"
        ? ["MIG no.", "Ward", "Owner", "Old holding no.", "Old PID", "Note"]
        : ["Holding no.", "Ward", "Owner", "Old holding no.", "Old PID", "Stage", "Entered by", "Since", "Days", "Note"];
  const cells = (r: DashListRow): string[] =>
    pick.category === "mnn"
      ? [
          r.holdingNo ?? "",
          r.formerNo ?? "",
          r.ward ?? "",
          r.ownerName ?? "",
          r.oldHoldingNo ?? "",
          r.oldPid ?? "",
          date(r.since),
          r.by ?? "",
        ]
      : pick.category === "mig"
        ? [r.holdingNo ?? "", r.ward ?? "", r.ownerName ?? "", r.oldHoldingNo ?? "", r.oldPid ?? "", r.note ?? ""]
        : [
            r.holdingNo ?? "",
            r.ward ?? "",
            r.ownerName ?? "",
            r.oldHoldingNo ?? "",
            r.oldPid ?? "",
            r.stage ? (r.stage === "other" && r.stageDetail ? `With ${r.stageDetail.replace(/_/g, " ")}` : MUNG_STAGE_LABEL[r.stage]) : "",
            r.enteredBy ?? "",
            r.stage === "not_submitted" ? "" : date(r.since),
            r.days === null || r.stage === "not_submitted" ? "" : String(r.days),
            r.note ?? "",
          ];

  async function openPrint() {
    setPreparing(true);
    setError(null);
    try {
      const all = await fetchMigDashboardList({
        category: pick.category,
        stage: pick.stage,
        ward: ward || undefined,
        q: q.trim() || undefined,
        all: true,
      });
      setPrintList({
        title,
        subtitle: `${ward ? `Ward ${ward}` : "All wards"} · ${n(all.rows.length)} holding${all.rows.length === 1 ? "" : "s"}`,
        columns,
        rows: all.rows.map(cells),
        fileName: `old-records-${pick.category}${pick.stage ? `-${pick.stage}` : ""}${ward ? `-ward-${ward}` : ""}`,
        blankColumns: [],
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not prepare the list.");
    } finally {
      setPreparing(false);
    }
  }

  const card = (active: boolean) =>
    `rounded-xl border p-3 text-left transition hover:border-nnm-blue ${active ? "border-nnm-blue bg-blue-50 ring-1 ring-nnm-blue" : "border-slate-200 bg-white"}`;
  const t = dash?.totals;
  const cellBtn = (v: number, p: Pick, w: string) =>
    v ? (
      <button onClick={() => choose(p, w)} className="font-semibold text-nnm-blue hover:underline">
        {n(v)}
      </button>
    ) : (
      <span className="text-slate-300">0</span>
    );
  const pages = list ? Math.max(1, Math.ceil(list.total / list.pageSize)) : 1;

  const viewTabs = (
    <div className="flex flex-wrap gap-1 border-b border-slate-200">
      {(
        [
          ["status", "Holdings at each level"],
          ["surveyors", "Surveyor-wise & date-wise report"],
        ] as const
      ).map(([v, l]) => (
        <button
          key={v}
          onClick={() => setView(v)}
          className={`-mb-px border-b-2 px-3 py-2 text-sm font-semibold ${view === v ? "border-nnm-blue text-nnm-blue" : "border-transparent text-slate-500"}`}
        >
          {l}
        </button>
      ))}
    </div>
  );
  if (view === "surveyors")
    return (
      <div className="space-y-4">
        {viewTabs}
        <OldRecordsSurveyorReport wards={(dash?.wards ?? []).map((w) => w.ward).filter((w) => w !== "-")} />
      </div>
    );

  return (
    <div className="space-y-4">
      {viewTabs}
      {error && (
        <p role="alert" className="flex items-center gap-2 rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700">
          <AlertCircle className="h-4 w-4 shrink-0" /> {error}
        </p>
      )}
      {!t ? (
        !error && <Loader2 className="h-5 w-5 animate-spin text-slate-400" />
      ) : (
        <>
          {dash.scoped && <p className="text-xs text-slate-500">Counts for your wards only.</p>}
          <div className="grid gap-3 sm:grid-cols-3">
            <button className={card(pick.category === "mig")} onClick={() => choose({ category: "mig" })}>
              <p className="text-xs font-medium uppercase text-slate-500">MIG · survey not started</p>
              <p className="mt-1 text-2xl font-bold text-slate-900">{n(t.mig)}</p>
            </button>
            <button className={card(pick.category === "mung" && !pick.stage)} onClick={() => choose({ category: "mung" })}>
              <p className="text-xs font-medium uppercase text-slate-500">MUNG-MIG · survey in progress</p>
              <p className="mt-1 text-2xl font-bold text-amber-700">{n(t.mung.total)}</p>
            </button>
            <button className={card(pick.category === "mnn")} onClick={() => choose({ category: "mnn" })}>
              <p className="text-xs font-medium uppercase text-slate-500">MNN · survey completed</p>
              <p className="mt-1 text-2xl font-bold text-green-700">{n(t.mnn)}</p>
            </button>
          </div>

          <div>
            <p className="mb-2 text-sm font-semibold text-slate-700">MUNG-MIG pending at each level</p>
            <div className="grid gap-2 sm:grid-cols-5">
              {STAGES.filter((s) => s !== "other" || t.mung.other > 0).map((s) => (
                <button
                  key={s}
                  className={card(pick.category === "mung" && pick.stage === s)}
                  onClick={() => choose({ category: "mung", stage: s })}
                >
                  <p className="text-xs text-slate-500">{MUNG_STAGE_LABEL[s]}</p>
                  <p className="mt-0.5 text-xl font-bold text-slate-900">{n(t.mung[STAGE_KEY[s]])}</p>
                  {s !== "not_submitted" && dash.oldestDays[s] != null && (
                    <p className="text-xs text-slate-400">
                      oldest waiting {dash.oldestDays[s]} day{dash.oldestDays[s] === 1 ? "" : "s"}
                    </p>
                  )}
                </button>
              ))}
            </div>
          </div>

          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-xs text-slate-500">
                <tr>
                  <th className="px-3 py-2 text-left">Ward</th>
                  <th className="px-3 py-2 text-right">MIG</th>
                  <th className="px-3 py-2 text-right">Not submitted</th>
                  <th className="px-3 py-2 text-right">Tax Daroga</th>
                  <th className="px-3 py-2 text-right">City Manager</th>
                  <th className="px-3 py-2 text-right">Sent back</th>
                  {t.mung.other > 0 && <th className="px-3 py-2 text-right">Other desk</th>}
                  <th className="px-3 py-2 text-right">MUNG-MIG total</th>
                  <th className="px-3 py-2 text-right">MNN</th>
                </tr>
              </thead>
              <tbody>
                {dash.wards.map((w) => (
                  <tr key={w.ward} className="border-t border-slate-100">
                    <td className="px-3 py-1.5">Ward {w.ward}</td>
                    <td className="px-3 py-1.5 text-right">{cellBtn(w.mig, { category: "mig" }, w.ward)}</td>
                    <td className="px-3 py-1.5 text-right">
                      {cellBtn(w.notSubmitted, { category: "mung", stage: "not_submitted" }, w.ward)}
                    </td>
                    <td className="px-3 py-1.5 text-right">{cellBtn(w.taxDaroga, { category: "mung", stage: "tax_daroga" }, w.ward)}</td>
                    <td className="px-3 py-1.5 text-right">
                      {cellBtn(w.cityManager, { category: "mung", stage: "city_manager" }, w.ward)}
                    </td>
                    <td className="px-3 py-1.5 text-right">{cellBtn(w.sentBack, { category: "mung", stage: "sent_back" }, w.ward)}</td>
                    {t.mung.other > 0 && (
                      <td className="px-3 py-1.5 text-right">{cellBtn(w.other, { category: "mung", stage: "other" }, w.ward)}</td>
                    )}
                    <td className="px-3 py-1.5 text-right">
                      {cellBtn(w.notSubmitted + w.taxDaroga + w.cityManager + w.sentBack + w.other, { category: "mung" }, w.ward)}
                    </td>
                    <td className="px-3 py-1.5 text-right">{cellBtn(w.mnn, { category: "mnn" }, w.ward)}</td>
                  </tr>
                ))}
                {dash.wards.length === 0 && (
                  <tr>
                    <td colSpan={9} className="px-3 py-6 text-center text-slate-400">
                      No old records yet.
                    </td>
                  </tr>
                )}
              </tbody>
              {dash.wards.length > 0 && (
                <tfoot className="border-t-2 border-slate-200 bg-slate-50 font-semibold">
                  <tr>
                    <td className="px-3 py-2">Total</td>
                    <td className="px-3 py-2 text-right">{n(t.mig)}</td>
                    <td className="px-3 py-2 text-right">{n(t.mung.notSubmitted)}</td>
                    <td className="px-3 py-2 text-right">{n(t.mung.taxDaroga)}</td>
                    <td className="px-3 py-2 text-right">{n(t.mung.cityManager)}</td>
                    <td className="px-3 py-2 text-right">{n(t.mung.sentBack)}</td>
                    {t.mung.other > 0 && <td className="px-3 py-2 text-right">{n(t.mung.other)}</td>}
                    <td className="px-3 py-2 text-right">{n(t.mung.total)}</td>
                    <td className="px-3 py-2 text-right">{n(t.mnn)}</td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </>
      )}

      <div id="od-list" className="scroll-mt-4 space-y-3">
        <div className="flex flex-wrap items-end gap-2 rounded-xl border border-slate-200 bg-white p-3">
          <h2 className="w-full text-sm font-semibold text-slate-800">{title}</h2>
          <div>
            <label className="mb-1 block text-xs text-slate-500" htmlFor="od-ward">
              Ward
            </label>
            <select
              id="od-ward"
              value={ward}
              onChange={(e) => {
                setWard(e.target.value);
                setPage(1);
              }}
              className={input}
            >
              <option value="">All wards</option>
              {(dash?.wards ?? []).map((w) => (
                <option key={w.ward} value={w.ward}>
                  Ward {w.ward}
                </option>
              ))}
            </select>
          </div>
          {pick.category === "mung" && (
            <div>
              <label className="mb-1 block text-xs text-slate-500" htmlFor="od-stage">
                Level
              </label>
              <select
                id="od-stage"
                value={pick.stage ?? ""}
                onChange={(e) => {
                  setPick({ category: "mung", stage: (e.target.value || undefined) as MungStage | undefined });
                  setPage(1);
                }}
                className={input}
              >
                <option value="">All levels</option>
                {STAGES.map((s) => (
                  <option key={s} value={s}>
                    {MUNG_STAGE_LABEL[s]}
                  </option>
                ))}
              </select>
            </div>
          )}
          <div className="min-w-48 flex-1">
            <label className="mb-1 block text-xs text-slate-500" htmlFor="od-q">
              Holding no. / old holding no. / old PID / owner
            </label>
            <input
              id="od-q"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  setPage(1);
                  loadList();
                }
              }}
              className={`${input} w-full`}
            />
          </div>
          <button
            onClick={() => {
              setPage(1);
              loadList();
            }}
            className="inline-flex items-center gap-1.5 rounded-md bg-nnm-blue px-4 py-2 text-sm font-semibold text-white"
          >
            <Search className="h-4 w-4" /> Search
          </button>
          <button
            onClick={openPrint}
            disabled={preparing || !list?.total}
            className="inline-flex items-center gap-1.5 rounded-md border border-nnm-blue px-4 py-2 text-sm font-semibold text-nnm-blue disabled:opacity-50"
          >
            {preparing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Printer className="h-4 w-4" />} List (print / Excel)
          </button>
        </div>

        {!list ? (
          <Loader2 className="h-5 w-5 animate-spin text-slate-400" />
        ) : list.rows.length === 0 ? (
          <p className="rounded-xl border border-slate-200 bg-white p-6 text-center text-sm text-slate-400">No holdings here.</p>
        ) : (
          <>
            <p className="text-xs text-slate-500">
              {n(list.total)} holding{list.total === 1 ? "" : "s"}
              {pick.category === "mung" ? " - longest waiting first" : ""}
            </p>
            <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-xs text-slate-500">
                  <tr>
                    <th className="px-3 py-2 text-left">#</th>
                    {columns.map((c) => (
                      <th key={c} className="whitespace-nowrap px-3 py-2 text-left">
                        {c}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {list.rows.map((r, i) => (
                    <tr key={`${r.holdingNo}-${i}`} className="border-t border-slate-100">
                      <td className="px-3 py-1.5 text-slate-400">{(list.page - 1) * list.pageSize + i + 1}</td>
                      {cells(r).map((c, j) => (
                        <td
                          key={j}
                          className={`px-3 py-1.5 ${j === 0 ? "whitespace-nowrap font-mono text-xs" : ""} ${c.length > 40 ? "min-w-56" : "whitespace-nowrap"}`}
                        >
                          {c}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {pages > 1 && (
              <div className="flex items-center justify-center gap-3 text-sm">
                <button
                  disabled={page <= 1}
                  onClick={() => setPage(page - 1)}
                  className="inline-flex items-center gap-1 rounded-md border bg-white px-3 py-1.5 disabled:opacity-40"
                >
                  <ChevronLeft className="h-4 w-4" /> Previous
                </button>
                <span className="text-slate-500">
                  Page {page} of {pages}
                </span>
                <button
                  disabled={page >= pages}
                  onClick={() => setPage(page + 1)}
                  className="inline-flex items-center gap-1 rounded-md border bg-white px-3 py-1.5 disabled:opacity-40"
                >
                  Next <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            )}
          </>
        )}
      </div>
      {printList && <SurveyWardListPrint list={printList} onClose={() => setPrintList(null)} />}
    </div>
  );
}
