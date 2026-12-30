"use client";

import { useState } from "react";
import { AlertCircle, FileImage, Loader2, Printer, Search } from "lucide-react";
import { AdminHeader } from "@/components/admin-header";
import { useAdminGuard } from "@/lib/use-admin-guard";
import { ReceiptReprintView } from "@/components/operator/receipt-reprint-view";
import { ShopReceiptReprintView } from "@/components/operator/shop-receipt-reprint-view";
import { fetchReceiptReprintAdmin, type PrintableReceiptHistory } from "@/lib/admin-api";
import { fetchShopReceiptReprintAdmin, type PrintableShopReceiptHistory } from "@/lib/admin-shop-api";
import { openHoldingPhoto, openReceiptProof, searchReceipts, type ReceiptKind, type ReceiptSearchResult } from "@/lib/receipt-search-api";

const ROLES = [
  "commissioner",
  "deputy_commissioner",
  "city_manager",
  "tax_daroga",
  "stall_prabhari",
  "agency_project_manager",
  "agency_team_leader",
];

const KIND_LABEL: Record<ReceiptKind, string> = {
  property_tax: "Property tax receipt",
  shop_rent: "Shop rent receipt",
  old_bill: "Old tax bill (entered later)",
  historical: "Old payment (historical settlement)",
};

const STATUS_CLASS: Record<string, string> = {
  paid: "bg-green-100 text-green-800",
  recorded: "bg-blue-100 text-blue-800",
  cancelled: "bg-red-100 text-red-800",
  bounced: "bg-red-100 text-red-800",
  failed: "bg-red-100 text-red-800",
  pending: "bg-amber-100 text-amber-800",
};

const inr = (v: string) => `₹${Number(v).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const dmy = (v: string | null) => (v ? v.split("-").reverse().join("-") : "-");

export default function ReceiptSearchPage() {
  const admin = useAdminGuard();
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ query: string; results: ReceiptSearchResult[]; truncated: boolean } | null>(null);
  const [opening, setOpening] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<PrintableReceiptHistory | null>(null);
  const [shopReceipt, setShopReceipt] = useState<PrintableShopReceiptHistory | null>(null);

  async function search(e: React.FormEvent) {
    e.preventDefault();
    if (!query.trim()) return;
    setBusy(true);
    setError(null);
    try {
      setResult(await searchReceipts(query.trim()));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not search receipts.");
      setResult(null);
    } finally {
      setBusy(false);
    }
  }

  async function open(r: ReceiptSearchResult) {
    const key = `${r.kind}:${r.receiptNo}:${r.recordId ?? ""}`;
    setOpening(key);
    setError(null);
    try {
      if (r.kind === "property_tax") setReceipt(await fetchReceiptReprintAdmin(r.receiptNo));
      else if (r.kind === "shop_rent") setShopReceipt(await fetchShopReceiptReprintAdmin(r.receiptNo));
      else await openReceiptProof(r);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not open this receipt.");
    } finally {
      setOpening(null);
    }
  }

  if (!admin) return <div className="flex min-h-screen items-center justify-center text-sm text-slate-400">Loading…</div>;

  if (!ROLES.includes(admin.role)) {
    return (
      <div className="min-h-screen bg-slate-50">
        <AdminHeader admin={admin} />
        <main className="mx-auto max-w-2xl px-6 py-10">
          <div role="alert" className="flex items-center gap-2 rounded-md border border-red-200 bg-red-50 p-4 text-sm text-red-700">
            <AlertCircle className="h-4 w-4 shrink-0" />
            Receipt search is not available for this login.
          </div>
        </main>
      </div>
    );
  }

  if (receipt || shopReceipt) {
    return (
      <div className="min-h-screen bg-slate-50">
        <div className="no-print">
          <AdminHeader admin={admin} />
        </div>
        <main className="mx-auto max-w-3xl px-6 py-10">
          {receipt && <ReceiptReprintView receipt={receipt} onClose={() => setReceipt(null)} />}
          {shopReceipt && <ShopReceiptReprintView receipt={shopReceipt} onClose={() => setShopReceipt(null)} />}
        </main>
      </div>
    );
  }

  const shopOnly = admin.role === "stall_prabhari";

  return (
    <div className="min-h-screen bg-slate-50">
      <AdminHeader admin={admin} />
      <main className="mx-auto max-w-6xl px-6 py-8">
        <h1 className="mb-1 text-2xl font-semibold text-slate-900">Receipt Search</h1>
        <p className="mb-5 text-sm text-slate-500">
          {shopOnly
            ? "Find any shop rent receipt by its receipt number and view or print it."
            : "Find any receipt by its number - property tax receipts (including the initial upload, cancelled and failed ones), shop rent receipts, and old bills / payments entered later - and view or print it."}
        </p>

        <form onSubmit={search} className="mb-5 flex flex-wrap gap-2 rounded-xl border border-slate-200 bg-white p-4">
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Receipt number, e.g. 40747 or 40747/Payment/04/12/2026"
            className="min-w-[260px] flex-1 rounded-md border border-slate-300 px-3 py-2.5 text-sm outline-none focus:ring-2 focus:ring-nnm-blue"
            autoFocus
          />
          <button
            type="submit"
            disabled={busy || !query.trim()}
            className="inline-flex items-center gap-2 rounded-md bg-nnm-blue px-5 py-2.5 text-sm font-medium text-white disabled:opacity-50"
          >
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />} Search
          </button>
          <p className="w-full text-xs text-slate-400">
            The exact receipt is shown first. With 3 or more characters, receipts whose number contains what you typed are listed as well.
          </p>
        </form>

        {error && (
          <div role="alert" className="mb-4 flex items-center gap-2 rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700">
            <AlertCircle className="h-4 w-4 shrink-0" /> {error}
          </div>
        )}

        {result && result.results.length === 0 && (
          <div className="rounded-xl border border-slate-200 bg-white p-6 text-center text-sm text-slate-500">
            No receipt found with the number <b>{result.query}</b>.
          </div>
        )}

        {result && result.results.length > 0 && (
          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-left text-xs uppercase text-slate-500">
                <tr>
                  <th className="px-3 py-2">Receipt</th>
                  <th className="px-3 py-2">Date</th>
                  <th className="px-3 py-2">Holding / Shop</th>
                  <th className="px-3 py-2 text-right">Amount</th>
                  <th className="px-3 py-2">Mode / collected by</th>
                  <th className="px-3 py-2">Years paid</th>
                  <th className="px-3 py-2">Status</th>
                  <th className="px-3 py-2"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {result.results.map((r) => {
                  const key = `${r.kind}:${r.receiptNo}:${r.recordId ?? ""}`;
                  const canOpen = r.kind === "property_tax" || r.kind === "shop_rent" || r.hasProof;
                  return (
                    <tr key={key} className={r.exact ? "bg-yellow-50/60" : undefined}>
                      <td className="px-3 py-2 align-top">
                        <div className="font-semibold text-slate-900">{r.printedNo}</div>
                        <div className="text-xs text-slate-500">{KIND_LABEL[r.kind]}</div>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 align-top">{dmy(r.date)}</td>
                      <td className="px-3 py-2 align-top">
                        <div className="font-medium">{r.holdingNo ?? r.shopNo}</div>
                        <div className="text-xs text-slate-500">
                          {r.name ?? ""}
                          {r.ward ? ` · ${r.holdingNo ? `Ward ${r.ward}` : r.ward}` : ""}
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-right align-top font-medium">{inr(r.amount)}</td>
                      <td className="px-3 py-2 align-top text-xs">
                        <div>{r.paymentMode ?? "-"}</div>
                        <div className="text-slate-500">{r.collectedBy ?? ""}</div>
                      </td>
                      <td className="px-3 py-2 align-top text-xs">{r.yearsPaid ?? "-"}</td>
                      <td className="px-3 py-2 align-top">
                        <span
                          className={`rounded-full px-2 py-0.5 text-xs font-medium capitalize ${STATUS_CLASS[r.status] ?? "bg-slate-100 text-slate-700"}`}
                        >
                          {r.status}
                        </span>
                        {r.statusNote && <div className="mt-1 max-w-[220px] text-xs text-slate-500">{r.statusNote}</div>}
                        {r.hasHoldingPhoto && (
                          <button
                            onClick={() =>
                              openHoldingPhoto(r.receiptNo).catch((e) =>
                                setError(e instanceof Error ? e.message : "Could not open the photo."),
                              )
                            }
                            className="mt-1 block text-xs font-semibold text-nnm-blue underline"
                          >
                            Holding photo
                          </button>
                        )}
                      </td>
                      <td className="px-3 py-2 text-right align-top">
                        {canOpen && (
                          <button
                            type="button"
                            onClick={() => open(r)}
                            disabled={opening === key}
                            className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                          >
                            {opening === key ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : r.kind === "property_tax" || r.kind === "shop_rent" ? (
                              <Printer className="h-3.5 w-3.5" />
                            ) : (
                              <FileImage className="h-3.5 w-3.5" />
                            )}
                            {r.kind === "property_tax" || r.kind === "shop_rent" ? "View / print" : "View bill"}
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {result.truncated && (
              <p className="border-t border-slate-100 px-3 py-2 text-xs text-amber-700">
                Only the first 50 matches are shown - type more of the number.
              </p>
            )}
          </div>
        )}
      </main>
    </div>
  );
}
