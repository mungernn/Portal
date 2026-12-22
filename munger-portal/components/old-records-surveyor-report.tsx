"use client";

import { useEffect, useState } from "react";
import { AlertCircle, Download, Loader2 } from "lucide-react";
import { fetchMigSurveyorReport, type SurveyorDayRow, type SurveyorRow } from "@/lib/mig-records-api";

const ROLE: Record<string, string> = {
  surveyor: "Surveyor",
  tax_daroga: "Tax Daroga",
  city_manager: "City Manager",
  deputy_commissioner: "DMC",
  commissioner: "Commissioner",
  tax_surveyor: "Tax Surveyor",
};
const input = "rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-nnm-blue focus:outline-none";
const dmy = (d: string) => d.split("-").reverse().join("-");
const z = (v: number) => (v ? v.toLocaleString("en-IN") : <span className="text-slate-300">0</span>);

function csv(name: string, header: string[], rows: (string | number)[][]) {
  const cell = (v: string | number) => (/[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
  const blob = new Blob(["\ufeff" + [header, ...rows].map((r) => r.map(cell).join(",")).join("\n")], { type: "text/csv;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `${name}.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
}

/** Surveys submitted by each surveyor, what the next levels did with them, date by date; and what is pending with each surveyor now. */
export function OldRecordsSurveyorReport({ wards }: { wards: string[] }) {
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [ward, setWard] = useState("");
  const [data, setData] = useState<Awaited<ReturnType<typeof fetchMigSurveyorReport>> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function load(f: { from: string; to: string; ward: string }) {
    setLoading(true);
    setError(null);
    try {
      const r = await fetchMigSurveyorReport(f);
      setData(r);
      setFrom(r.from);
      setTo(r.to);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load the report.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load({ from: "", to: "", ward: "" });
  }, []);

  const sum = (k: keyof SurveyorRow) => (data?.surveyors ?? []).reduce((s, r) => s + Number(r[k]), 0);
  const th = "whitespace-nowrap px-3 py-2 text-right";
  const td = "px-3 py-1.5 text-right";

  function downloadSurveyors(rows: SurveyorRow[]) {
    csv(
      `surveyor-report-${data?.from}-to-${data?.to}`,
      [
        "Surveyor",
        "Pending: not yet submitted",
        "Pending: sent back to correct",
        "Waiting with Tax Daroga",
        "Waiting with City Manager",
        "At another desk",
        "Surveys submitted",
        "Resubmitted after correction",
        "Forwarded by next level",
        "Final approved (MNN)",
        "Sent back",
        "Rejected",
      ],
      rows.map((r) => [
        r.surveyor,
        r.pendingNotSubmitted,
        r.pendingSentBack,
        r.withTaxDaroga,
        r.withCityManager,
        r.withOther,
        r.submitted,
        r.resubmitted,
        r.forwarded,
        r.finalApproved,
        r.sentBack,
        r.rejected,
      ]),
    );
  }
  function downloadDays(rows: SurveyorDayRow[]) {
    csv(
      `date-wise-survey-report-${data?.from}-to-${data?.to}`,
      ["Date", "Officer", "Role", "Surveys submitted", "Resubmitted", "Forwarded to next level", "Final approved", "Sent back", "Rejected"],
      rows.map((r) => [
        dmy(r.date),
        r.officer,
        ROLE[r.role] ?? r.role,
        r.submitted,
        r.resubmitted,
        r.forwarded,
        r.finalApproved,
        r.sentBack,
        r.rejected,
      ]),
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-2 rounded-xl border border-slate-200 bg-white p-3">
        <label className="text-xs text-slate-500">
          From
          <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className={`${input} mt-1 block`} />
        </label>
        <label className="text-xs text-slate-500">
          To
          <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className={`${input} mt-1 block`} />
        </label>
        <label className="text-xs text-slate-500">
          Ward
          <select
            value={ward}
            onChange={(e) => {
              setWard(e.target.value);
              load({ from, to, ward: e.target.value });
            }}
            className={`${input} mt-1 block`}
          >
            <option value="">All wards</option>
            {wards.map((w) => (
              <option key={w} value={w}>
                Ward {w}
              </option>
            ))}
          </select>
        </label>
        <button
          onClick={() => load({ from, to, ward })}
          disabled={loading}
          className="inline-flex items-center gap-1.5 rounded-md bg-nnm-blue px-4 py-2 text-sm font-semibold text-white disabled:opacity-60"
        >
          {loading && <Loader2 className="h-4 w-4 animate-spin" />} Show
        </button>
      </div>
      {error && (
        <p role="alert" className="flex items-center gap-2 rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700">
          <AlertCircle className="h-4 w-4 shrink-0" /> {error}
        </p>
      )}
      {!data ? (
        !error && <Loader2 className="h-5 w-5 animate-spin text-slate-400" />
      ) : (
        <>
          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
            <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 px-4 py-3">
              <h3 className="mr-auto text-sm font-semibold text-slate-800">
                Each surveyor - {dmy(data.from)} to {dmy(data.to)}, and pending now
              </h3>
              <button
                onClick={() => downloadSurveyors(data.surveyors)}
                disabled={!data.surveyors.length}
                className="inline-flex items-center gap-1 rounded-md border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-600 disabled:opacity-40"
              >
                <Download className="h-3.5 w-3.5" /> Excel
              </button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-xs text-slate-500">
                  <tr>
                    <th rowSpan={2} className="px-3 py-2 text-left align-bottom">
                      Surveyor
                    </th>
                    <th colSpan={2} className="border-b border-slate-200 bg-amber-50 px-3 py-1 text-center">
                      Pending with the surveyor now
                    </th>
                    <th colSpan={2} className="border-b border-l border-slate-200 px-3 py-1 text-center">
                      Their surveys waiting with
                    </th>
                    <th colSpan={6} className="border-b border-l border-slate-200 px-3 py-1 text-center">
                      In the period
                    </th>
                  </tr>
                  <tr>
                    <th className={`${th} bg-amber-50`}>Not yet submitted</th>
                    <th className={`${th} bg-amber-50`}>Sent back to correct</th>
                    <th className={`${th} border-l border-slate-200`}>Tax Daroga</th>
                    <th className={th}>City Manager</th>
                    <th className={`${th} border-l border-slate-200`}>Surveys submitted</th>
                    <th className={th}>Resubmitted</th>
                    <th className={th}>Forwarded by next level</th>
                    <th className={th}>Final approved (MNN)</th>
                    <th className={th}>Sent back</th>
                    <th className={th}>Rejected</th>
                  </tr>
                </thead>
                <tbody>
                  {data.surveyors.map((r) => (
                    <tr key={r.surveyor} className="border-t border-slate-100">
                      <td className="whitespace-nowrap px-3 py-1.5">{r.surveyor}</td>
                      <td className={`${td} bg-amber-50/50 font-semibold`}>{z(r.pendingNotSubmitted)}</td>
                      <td className={`${td} bg-amber-50/50 font-semibold`}>{z(r.pendingSentBack)}</td>
                      <td className={`${td} border-l border-slate-100`}>{z(r.withTaxDaroga)}</td>
                      <td className={td}>
                        {z(r.withCityManager)}
                        {r.withOther > 0 && <span className="ml-1 text-xs text-slate-400">(+{r.withOther} other)</span>}
                      </td>
                      <td className={`${td} border-l border-slate-100 font-semibold`}>{z(r.submitted)}</td>
                      <td className={td}>{z(r.resubmitted)}</td>
                      <td className={td}>{z(r.forwarded)}</td>
                      <td className={td}>{z(r.finalApproved)}</td>
                      <td className={td}>{z(r.sentBack)}</td>
                      <td className={td}>{z(r.rejected)}</td>
                    </tr>
                  ))}
                  {data.surveyors.length === 0 && (
                    <tr>
                      <td colSpan={11} className="px-3 py-6 text-center text-slate-400">
                        Nothing in this period.
                      </td>
                    </tr>
                  )}
                </tbody>
                {data.surveyors.length > 0 && (
                  <tfoot className="border-t-2 border-slate-200 bg-slate-50 font-semibold">
                    <tr>
                      <td className="px-3 py-2">Total</td>
                      {(
                        [
                          "pendingNotSubmitted",
                          "pendingSentBack",
                          "withTaxDaroga",
                          "withCityManager",
                          "submitted",
                          "resubmitted",
                          "forwarded",
                          "finalApproved",
                          "sentBack",
                          "rejected",
                        ] as (keyof SurveyorRow)[]
                      ).map((k) => (
                        <td key={k} className="px-3 py-2 text-right">
                          {sum(k).toLocaleString("en-IN")}
                        </td>
                      ))}
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
            <p className="border-t border-slate-100 px-4 py-2 text-xs text-slate-500">
              &quot;Forwarded&quot;, &quot;Final approved&quot;, &quot;Sent back&quot; and &quot;Rejected&quot; count what the Tax Daroga /
              City Manager did in the period with that surveyor&apos;s surveys. &quot;Not yet submitted&quot; is MUNG-MIG holdings the
              surveyor took up or has open as a draft. &quot;Not taken up by anyone&quot; is MUNG-MIG holdings (mostly from the earlier
              upload) nobody has started.
            </p>
          </div>

          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
            <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 px-4 py-3">
              <h3 className="mr-auto text-sm font-semibold text-slate-800">
                Date-wise - surveys submitted and forwarded to the next level
              </h3>
              <button
                onClick={() => downloadDays(data.days)}
                disabled={!data.days.length}
                className="inline-flex items-center gap-1 rounded-md border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-600 disabled:opacity-40"
              >
                <Download className="h-3.5 w-3.5" /> Excel
              </button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-xs text-slate-500">
                  <tr>
                    <th className="px-3 py-2 text-left">Date</th>
                    <th className="px-3 py-2 text-left">Officer</th>
                    <th className="px-3 py-2 text-left">Role</th>
                    <th className={th}>Surveys submitted</th>
                    <th className={th}>Resubmitted</th>
                    <th className={th}>Forwarded to next level</th>
                    <th className={th}>Final approved</th>
                    <th className={th}>Sent back</th>
                    <th className={th}>Rejected</th>
                  </tr>
                </thead>
                <tbody>
                  {data.days.map((r, i) => (
                    <tr
                      key={`${r.date}-${r.officer}-${r.role}`}
                      className={`border-t ${i > 0 && data.days[i - 1]!.date !== r.date ? "border-slate-300" : "border-slate-100"}`}
                    >
                      <td className="whitespace-nowrap px-3 py-1.5">{i === 0 || data.days[i - 1]!.date !== r.date ? dmy(r.date) : ""}</td>
                      <td className="whitespace-nowrap px-3 py-1.5">{r.officer}</td>
                      <td className="whitespace-nowrap px-3 py-1.5 text-slate-500">{ROLE[r.role] ?? r.role}</td>
                      <td className={td}>{z(r.submitted)}</td>
                      <td className={td}>{z(r.resubmitted)}</td>
                      <td className={td}>{z(r.forwarded)}</td>
                      <td className={td}>{z(r.finalApproved)}</td>
                      <td className={td}>{z(r.sentBack)}</td>
                      <td className={td}>{z(r.rejected)}</td>
                    </tr>
                  ))}
                  {data.days.length === 0 && (
                    <tr>
                      <td colSpan={9} className="px-3 py-6 text-center text-slate-400">
                        Nothing in this period.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
