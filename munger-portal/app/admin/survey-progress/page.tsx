"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { AlertCircle } from "lucide-react";
import { AdminHeader } from "@/components/admin-header";
import { useAdminGuard } from "@/lib/use-admin-guard";
import { fetchSurveyProgress, type SurveyProgressCounts } from "@/lib/survey-field-api";

const ROLES = ["commissioner", "deputy_commissioner", "city_manager", "tax_daroga"];

type Data = Awaited<ReturnType<typeof fetchSurveyProgress>>;

const COLS: { key: keyof SurveyProgressCounts; label: string; tone: string }[] = [
  { key: "toEnter", label: "Approved old records - details to enter", tone: "text-slate-700" },
  { key: "notSubmitted", label: "Entry started, not submitted", tone: "text-slate-700" },
  { key: "withTaxDaroga", label: "Pending with Tax Daroga", tone: "text-amber-700" },
  { key: "withCityManager", label: "Pending with City Manager (final)", tone: "text-amber-700" },
  { key: "sentBack", label: "Sent back to surveyor", tone: "text-red-700" },
  { key: "finalized", label: "Finalized (MNN no. given)", tone: "text-green-700" },
];

/** MIG survey entries pending at each level, ward by ward, with how long the oldest has waited at each desk. */
export default function SurveyProgressPage() {
  const admin = useAdminGuard();
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!admin || !ROLES.includes(admin.role)) return;
    fetchSurveyProgress()
      .then(setData)
      .catch((e) => setError(e instanceof Error ? e.message : "Could not load."));
  }, [admin]);

  if (!admin) return <div className="flex min-h-screen items-center justify-center text-sm text-slate-400">Loading…</div>;
  const t = data?.totals;
  const oldest = (stage: string) => {
    const d = data?.oldestDays[stage];
    return d === null || d === undefined ? null : d === 0 ? "oldest: today" : `oldest: ${d} day${d === 1 ? "" : "s"}`;
  };

  return (
    <div className="min-h-screen bg-slate-50">
      <AdminHeader admin={admin} />
      <main className="mx-auto max-w-6xl px-6 py-8">
        <h1 className="mb-1 text-2xl font-semibold text-slate-900">MIG Survey - Progress</h1>
        <p className="mb-5 text-sm text-slate-500">
          Details entered by the MIG Surveyor / Tax Surveyor for old (MUNG-MIG) holdings go to the Tax Daroga, then the City Manager for
          final approval (the holding then gets its MNN- number). How many are pending at each level, ward by ward.
        </p>
        {!ROLES.includes(admin.role) && (
          <div role="alert" className="rounded-md border border-red-200 bg-red-50 p-4 text-sm text-red-700">
            Not available for this login.
          </div>
        )}
        {error && (
          <div role="alert" className="mb-4 flex items-center gap-2 rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700">
            <AlertCircle className="h-4 w-4 shrink-0" /> {error}
          </div>
        )}
        {t && data && (
          <>
            <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-6">
              {COLS.map((c) => (
                <div key={c.key} className="rounded-xl border border-slate-200 bg-white p-4">
                  <p className="text-xs text-slate-500">{c.label}</p>
                  <p className={`text-2xl font-semibold ${c.tone}`}>{t[c.key].toLocaleString("en-IN")}</p>
                  {c.key === "withTaxDaroga" && oldest("tax_daroga") && <p className="text-xs text-slate-500">{oldest("tax_daroga")}</p>}
                  {c.key === "withCityManager" && oldest("city_manager") && (
                    <p className="text-xs text-slate-500">{oldest("city_manager")}</p>
                  )}
                </div>
              ))}
            </div>
            {t.withOther > 0 && (
              <p className="mb-4 rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
                {t.withOther} entr{t.withOther === 1 ? "y is" : "ies are"} still at a desk of the earlier chain (run the latest migration on
                the server).
              </p>
            )}
            <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-xs uppercase text-slate-500">
                  <tr>
                    <th className="px-3 py-2 text-left">Ward</th>
                    {COLS.map((c) => (
                      <th key={c.key} className="px-3 py-2 text-right">
                        {c.label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.wards.map((w) => (
                    <tr key={w.ward}>
                      <td className="px-3 py-2 font-medium">Ward {w.ward}</td>
                      {COLS.map((c) => (
                        <td key={c.key} className={`px-3 py-2 text-right ${w[c.key] ? c.tone : "text-slate-300"}`}>
                          {w[c.key].toLocaleString("en-IN")}
                        </td>
                      ))}
                    </tr>
                  ))}
                  <tr className="bg-slate-50 font-semibold">
                    <td className="px-3 py-2">Total</td>
                    {COLS.map((c) => (
                      <td key={c.key} className="px-3 py-2 text-right">
                        {t[c.key].toLocaleString("en-IN")}
                      </td>
                    ))}
                  </tr>
                </tbody>
              </table>
            </div>
            <p className="mt-3 text-xs text-slate-500">
              The Tax Daroga and City Manager act on these entries in <b>Property Discrepancy Approvals</b>. The uploaded old records
              themselves (Operator → Tax Daroga → City Manager, MIG- number) are on{" "}
              <Link href="/admin/mig-records" className="text-nnm-blue underline">
                Old Records (MIG) - Approvals
              </Link>
              .
            </p>
          </>
        )}
      </main>
    </div>
  );
}
