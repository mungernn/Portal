"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { AlertCircle, ClipboardCheck, Loader2, Printer } from "lucide-react";
import { SurveyWardListPrint } from "@/components/survey-ward-list";
import { ForwardToOperatorButton } from "@/components/survey/forward-to-operator";
import {
  fetchPropertySurveyCounts,
  fetchPropertySurveyList,
  type PropertySurveyListEntry,
  type SurveyWorklistTab,
} from "@/lib/operator-api";

const STATE_LABEL: Record<PropertySurveyListEntry["state"], string> = {
  new: "To survey",
  sent_back: "Sent back by the Tax Daroga",
  visited_earlier: "Visited earlier - details to be entered",
  with_tax_daroga: "With the Tax Daroga",
  with_operator: "With the counter operator for entry",
};

/**
 * The Property Survey Worklist: holdings whose area / floors are not properly on record. Each is given automatically to
 * the Tax Surveyor of its ward, who surveys it here (full details, every floor); it then goes to the Tax Daroga, who can
 * correct the overall details - not the floors - and approves it, or sends it back. Shown to the Tax Surveyor (his wards),
 * Tax Daroga, City Manager, Commissioner and the counter operator (`adminToken` absent).
 */
export function PropertySurveyWorklist({
  adminToken,
  viewer,
}: {
  adminToken?: string | null;
  viewer?: { role: string; username: string };
}) {
  const [tab, setTab] = useState<SurveyWorklistTab>(viewer?.role === "tax_daroga" ? "with_tax_daroga" : "to_survey");
  const [list, setList] = useState<PropertySurveyListEntry[] | null>(null);
  const [counts, setCounts] = useState<{ toSurvey: number; sentBack: number; withTaxDaroga: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ward, setWard] = useState("");
  const [printing, setPrinting] = useState(false);

  const isSurveyor = viewer?.role === "tax_surveyor";
  const isDaroga = viewer?.role === "tax_daroga";
  const wardNo = (w: string | null) => (w ?? "").trim();
  const wards = Array.from(new Set((list ?? []).map((p) => wardNo(p.ward)).filter(Boolean))).sort(
    (a, b) => (parseInt(a, 10) || 0) - (parseInt(b, 10) || 0) || a.localeCompare(b),
  );
  const shown = (list ?? []).filter((p) => !ward || wardNo(p.ward) === ward);
  // The printed list runs in old holding / holding number order, so one locality is surveyed together.
  const num = (v: string | null) => parseInt((v ?? "").replace(/\D/g, ""), 10) || Number.MAX_SAFE_INTEGER;
  const printRows = [...shown].sort((a, b) => num(a.old_holding_no) - num(b.old_holding_no) || a.holding_no.localeCompare(b.holding_no));

  const [reload, setReload] = useState(0);
  useEffect(() => {
    setList(null);
    setError(null);
    fetchPropertySurveyList(tab, adminToken)
      .then(setList)
      .catch((err) => setError(err instanceof Error ? err.message : "Could not load the survey list."));
    fetchPropertySurveyCounts(adminToken)
      .then(setCounts)
      .catch(() => setCounts(null));
  }, [tab, adminToken, reload]);

  const surveyor = (p: PropertySurveyListEntry) =>
    p.assigned_surveyor
      ? `${p.assigned_surveyor}${p.assigned_surveyor_code ? ` (${p.assigned_surveyor_code})` : ""}`
      : "No Tax Surveyor for this ward";
  const mine = (p: PropertySurveyListEntry) => !p.assigned_surveyor_username || p.assigned_surveyor_username === viewer?.username;

  function action(p: PropertySurveyListEntry) {
    const btn = "shrink-0 rounded-md px-3 py-1.5 text-xs font-semibold";
    if (p.state === "with_tax_daroga" && p.request_id)
      return (
        <Link
          href={`/admin/property-discrepancy-requests/${p.request_id}`}
          className={`${btn} ${isDaroga ? "bg-nnm-blue text-white" : "border border-slate-300 text-slate-600"}`}
        >
          {isDaroga ? "Check & approve" : "View"}
        </Link>
      );
    if (p.state === "with_operator") return null;
    if (!isSurveyor || !mine(p)) return null;
    if (p.state === "sent_back" && p.request_id)
      return (
        <Link href={`/admin/report-property-discrepancy/resubmit/${p.request_id}`} className={`${btn} bg-red-600 text-white`}>
          Correct & resubmit
        </Link>
      );
    return (
      <div className="flex shrink-0 flex-col items-end gap-1.5">
        <Link
          href={`/admin/report-property-discrepancy?holding=${encodeURIComponent(p.holding_no)}&purpose=survey`}
          className={`${btn} bg-nnm-blue text-white`}
        >
          Survey (full form)
        </Link>
        <ForwardToOperatorButton
          compact
          target={{ holdingNo: p.holding_no }}
          label={`${p.holding_no} - ${p.owner_name}`}
          onDone={() => setReload((n) => n + 1)}
        />
      </div>
    );
  }

  const tabBtn = (t: SurveyWorklistTab, label: string, n: number | undefined, alert: boolean) => (
    <button
      onClick={() => {
        setTab(t);
        setWard("");
      }}
      className={`inline-flex items-center gap-2 rounded-md px-3 py-1.5 text-sm font-semibold ${
        tab === t ? "bg-nnm-blue text-white" : "border border-slate-200 text-slate-600 hover:bg-slate-100"
      }`}
    >
      {label}
      {n !== undefined && (
        <span
          className={`rounded-full px-2 py-0.5 text-xs ${alert && n > 0 ? "bg-red-600 text-white" : tab === t ? "bg-white/20" : "bg-slate-100"}`}
        >
          {n}
        </span>
      )}
    </button>
  );

  return (
    <main className="mx-auto max-w-4xl px-6 py-10">
      <h1 className="mb-1 flex items-center gap-2 text-2xl font-semibold text-slate-900">
        <ClipboardCheck className="h-6 w-6" />
        Property Survey Worklist
      </h1>
      <p className="mb-6 text-sm text-slate-500">
        Holdings whose area or floors are not properly on record. Each goes automatically to the Tax Surveyor of its ward, who surveys it
        and enters every floor; it then goes to the Tax Daroga, who can correct the overall details (plot area, road type, owner, use ...) -
        not the floors - and approves it.
        {isSurveyor ? " You see the holdings of your wards." : ""}
      </p>

      <div className="mb-5 flex flex-wrap gap-2">
        {tabBtn("to_survey", "To survey", counts?.toSurvey, isSurveyor)}
        {tabBtn("with_tax_daroga", "With Tax Daroga", counts?.withTaxDaroga, isDaroga)}
        {counts && counts.sentBack > 0 && (
          <span className="self-center text-xs font-semibold text-red-600">{counts.sentBack} sent back for correction</span>
        )}
      </div>

      {list && list.length > 0 && (
        <div className="mb-5 flex flex-wrap items-end gap-2 rounded-xl border border-slate-200 bg-white p-3">
          <div>
            <label className="mb-1 block text-xs text-slate-500" htmlFor="sw-ward">
              Ward
            </label>
            <select
              id="sw-ward"
              value={ward}
              onChange={(e) => setWard(e.target.value)}
              className="rounded-md border border-slate-300 px-3 py-2 text-sm"
            >
              <option value="">All wards</option>
              {wards.map((w) => (
                <option key={w} value={w}>
                  Ward {w}
                </option>
              ))}
            </select>
          </div>
          <button
            onClick={() => setPrinting(true)}
            disabled={!ward}
            title={ward ? undefined : "Choose a ward first"}
            className="inline-flex items-center gap-1.5 rounded-md border border-nnm-blue px-4 py-2 text-sm font-semibold text-nnm-blue disabled:opacity-50"
          >
            <Printer className="h-4 w-4" /> Ward list (print / Excel)
          </button>
          {!ward && <p className="text-xs text-slate-500">Choose a ward to print or download its list for the field.</p>}
        </div>
      )}
      {printing && ward && (
        <SurveyWardListPrint
          list={{
            title: tab === "to_survey" ? "Property survey list" : "Surveyed holdings - with the Tax Daroga",
            subtitle: `Ward ${ward} · ${printRows.length} holding${printRows.length === 1 ? "" : "s"} · Surveyor: ${printRows[0] ? surveyor(printRows[0]) : "-"}`,
            columns: ["Holding no.", "Old holding no.", "Owner", "Address", "Why", "Status"],
            rows: printRows.map((p) => [
              p.holding_no,
              p.old_holding_no ?? "",
              p.owner_name,
              p.address ?? "",
              p.resurvey_required ? `Resurvey - ${p.resurvey_reason ?? "area / floor details missing"}` : "Historical ARV only",
              STATE_LABEL[p.state],
            ]),
            fileName: `ward-${ward}-property-survey-list`,
          }}
          onClose={() => setPrinting(false)}
        />
      )}

      {error && (
        <div role="alert" className="mb-5 flex items-center gap-2 rounded-md border border-red-200 bg-red-50 p-4 text-sm text-red-700">
          <AlertCircle className="h-4 w-4 shrink-0" />
          {error}
        </div>
      )}

      {!list ? (
        !error && (
          <div className="flex items-center gap-2 text-sm text-slate-400">
            <Loader2 className="h-4 w-4 animate-spin" />
            Loading…
          </div>
        )
      ) : shown.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white p-6 text-center text-sm text-slate-400">Nothing here right now.</div>
      ) : (
        <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
          {shown.map((p) => (
            <div key={p.holding_no} className={`p-4 ${p.state === "sent_back" ? "bg-red-50/50" : ""}`}>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-slate-800">
                    {p.holding_no}
                    <span className="ml-2 text-xs font-normal text-slate-500">Ward {p.ward ?? "-"}</span>
                  </p>
                  <p className="text-xs text-slate-500">
                    {p.owner_name}
                    {p.address ? ` - ${p.address}` : ""}
                    {p.old_holding_no ? ` (old: ${p.old_holding_no})` : ""}
                  </p>
                  <p className="mt-1 text-xs text-slate-600">
                    Surveyor: <span className={p.assigned_surveyor ? "font-medium" : "font-medium text-amber-700"}>{surveyor(p)}</span>
                  </p>
                  {p.resurvey_required && (
                    <p className="mt-1 text-xs font-medium text-amber-700">
                      {p.resurvey_reason ?? "Area / floor details missing"} - tax collection is blocked until the survey is approved.
                    </p>
                  )}
                  {p.state === "sent_back" && (
                    <p className="mt-1 text-xs font-medium text-red-700">
                      Sent back{p.reverted_by ? ` by ${p.reverted_by}` : ""}: {p.revert_comment ?? "-"}
                    </p>
                  )}
                  {p.state === "visited_earlier" && <p className="mt-1 text-xs text-slate-500">{STATE_LABEL.visited_earlier}.</p>}
                  {p.state === "with_operator" && (
                    <p className="mt-1 text-xs text-blue-700">
                      GPS + photo sent by {p.surveyed_by ?? "the surveyor"} - with the counter operator for entry
                      {p.revert_comment ? ` (sent back${p.reverted_by ? ` by ${p.reverted_by}` : ""}: ${p.revert_comment})` : ""}.
                    </p>
                  )}
                  {p.state === "with_tax_daroga" && (
                    <p className="mt-1 text-xs text-green-700">
                      Surveyed by {p.surveyed_by ?? "-"}
                      {p.surveyed_at ? ` on ${p.surveyed_at.split("-").reverse().join("-")}` : ""} - with the Tax Daroga.
                    </p>
                  )}
                </div>
                {action(p)}
              </div>
            </div>
          ))}
        </div>
      )}
    </main>
  );
}
