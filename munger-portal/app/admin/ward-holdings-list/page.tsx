"use client";

import { useEffect, useState } from "react";
import { AlertCircle, Download, Loader2, Printer } from "lucide-react";
import { AdminHeader } from "@/components/admin-header";
import { useAdminGuard } from "@/lib/use-admin-guard";
import { downloadSurveyListCsv, SurveyWardListPrint, type SurveyWardList } from "@/components/survey-ward-list";
import { fetchWardHoldingsList, fetchWardHoldingsWards } from "@/lib/survey-field-api";

const ROLES = ["tax_surveyor", "mig_surveyor", "tax_daroga", "city_manager", "deputy_commissioner", "commissioner"];

/** Columns left blank on the printed list - to mark where each holding is on the ground. */
const BLANK_COLUMNS = ["Found? (Y/N)", "Location / landmark / lane", "Remarks"];

/**
 * Every registered holding of a ward, to print or download (Excel) and carry while surveying: mark where each holding
 * is, cover a whole locality in one visit, and check whether a property is already registered. Surveyors get their
 * assigned wards; the Tax Daroga and senior officers any ward.
 */
export default function WardHoldingsListPage() {
  const admin = useAdminGuard();
  const [wards, setWards] = useState<{ ward: string; n: number }[] | null>(null);
  const [ward, setWard] = useState("");
  const [busy, setBusy] = useState<"print" | "excel" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [printList, setPrintList] = useState<SurveyWardList | null>(null);

  useEffect(() => {
    if (!admin || !ROLES.includes(admin.role)) return;
    fetchWardHoldingsWards()
      .then((r) => {
        setWards(r.wards);
        if (r.wards.length === 1) setWard(r.wards[0]!.ward);
      })
      .catch((e) => setError(e instanceof Error ? e.message : "Could not load the wards."));
  }, [admin]);

  async function build(kind: "print" | "excel") {
    if (!ward) return;
    setBusy(kind);
    setError(null);
    try {
      const r = await fetchWardHoldingsList(ward);
      const list: SurveyWardList = {
        title: `Ward ${r.ward} - Registered Holdings`,
        subtitle: `${r.holdings.length} holding(s), by locality / address${r.truncated ? " (first 10,000)" : ""}`,
        columns: [
          "Holding No.",
          "Old Holding No.",
          "Owner (relation)",
          "Address / locality",
          "Mobile",
          "Built-up (sq ft)",
          "Usage",
          "Note",
        ],
        rows: r.holdings.map((h) => [
          h.holdingNo,
          h.oldHoldingNo ?? "",
          `${h.ownerName ?? ""}${h.relative ? ` (${h.relative})` : ""}`,
          h.address ?? "",
          h.mobile ?? "",
          h.builtUpSqft ? String(Math.round(h.builtUpSqft)) : "",
          (h.usage ?? "").length > 40 ? `${(h.usage ?? "").slice(0, 38)}…` : (h.usage ?? ""),
          h.note ?? "",
        ]),
        fileName: `ward-${r.ward}-holdings`,
        blankColumns: BLANK_COLUMNS,
      };
      if (kind === "print") setPrintList(list);
      else downloadSurveyListCsv(list);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load the list.");
    } finally {
      setBusy(null);
    }
  }

  if (!admin) return <div className="flex min-h-screen items-center justify-center text-sm text-slate-400">Loading…</div>;

  return (
    <div className="min-h-screen bg-slate-50">
      <AdminHeader admin={admin} />
      <main className="mx-auto max-w-3xl px-6 py-8">
        <h1 className="mb-1 text-2xl font-semibold text-slate-900">Ward Holdings List</h1>
        <p className="mb-5 text-sm text-slate-500">
          Every registered holding of a ward, in order of locality / address. Print it or download it as Excel and carry it while surveying:
          mark where each holding is, cover a whole locality in one visit, and check whether a property is already registered before
          treating it as new.
        </p>

        {!ROLES.includes(admin.role) ? (
          <div role="alert" className="rounded-md border border-red-200 bg-red-50 p-4 text-sm text-red-700">
            This list is for the Tax Surveyor, MIG Surveyor and Tax Daroga.
          </div>
        ) : (
          <div className="rounded-xl border border-slate-200 bg-white p-5">
            {error && (
              <div
                role="alert"
                className="mb-4 flex items-center gap-2 rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700"
              >
                <AlertCircle className="h-4 w-4 shrink-0" /> {error}
              </div>
            )}
            {wards === null ? (
              <p className="text-sm text-slate-400">Loading wards…</p>
            ) : wards.length === 0 ? (
              <p className="text-sm text-slate-600">
                No ward is assigned to you yet - ask the Tax Daroga / Commissioner to assign your wards.
              </p>
            ) : (
              <>
                <label className="mb-4 block text-sm font-medium text-slate-700">
                  Ward
                  <select
                    value={ward}
                    onChange={(e) => setWard(e.target.value)}
                    className="mt-1 block w-full max-w-xs rounded-md border border-slate-300 px-3 py-2 text-sm"
                  >
                    <option value="">Choose a ward</option>
                    {wards.map((w) => (
                      <option key={w.ward} value={w.ward}>
                        Ward {w.ward} ({w.n} holdings)
                      </option>
                    ))}
                  </select>
                </label>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={!ward || busy !== null}
                    onClick={() => void build("print")}
                    className="inline-flex items-center gap-2 rounded-md bg-nnm-blue px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
                  >
                    {busy === "print" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Printer className="h-4 w-4" />} Print list
                  </button>
                  <button
                    type="button"
                    disabled={!ward || busy !== null}
                    onClick={() => void build("excel")}
                    className="inline-flex items-center gap-2 rounded-md border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 disabled:opacity-50"
                  >
                    {busy === "excel" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />} Download Excel
                  </button>
                </div>
                <p className="mt-3 text-xs text-slate-500">
                  The printed list has blank columns to tick whether the holding was found and note its location / lane.
                </p>
              </>
            )}
          </div>
        )}
      </main>
      {printList && <SurveyWardListPrint list={printList} onClose={() => setPrintList(null)} />}
    </div>
  );
}
