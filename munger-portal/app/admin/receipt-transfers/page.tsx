"use client";

import { useEffect, useState } from "react";
import { AlertCircle, ArrowRight, CheckCircle2, Loader2, Search, XCircle } from "lucide-react";
import { AdminHeader } from "@/components/admin-header";
import { useAdminGuard } from "@/lib/use-admin-guard";
import {
  approveTransfer,
  fetchTransfers,
  previewTransfer,
  rejectTransfer,
  submitTransfer,
  type ReceiptTransfer,
  type TransferPreview,
} from "@/lib/receipt-transfer-api";

const ROLES = ["tax_daroga", "commissioner", "city_manager", "deputy_commissioner"];
const inr = (n: number) => `₹${n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const dt = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }) : "-";
const monthName = (ym: string) => new Date(`${ym}-01T00:00:00`).toLocaleDateString("en-IN", { month: "long", year: "numeric" });
const input = "rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-nnm-blue focus:outline-none";

/** Tax Daroga: receipt + correct holding + its notice -> checked -> reason -> sent to the Commissioner. */
function TransferForm({ onSent }: { onSent: (msg: string) => void }) {
  const [receiptNo, setReceiptNo] = useState("");
  const [toHoldingNo, setToHoldingNo] = useState("");
  const [toDemandNo, setToDemandNo] = useState("");
  // "notice": an existing notice of the correct holding; "backdate": a notice backdated to a month, made on approval.
  const [mode, setMode] = useState<"notice" | "backdate">("notice");
  const [month, setMonth] = useState("");
  const [reason, setReason] = useState("");
  const [preview, setPreview] = useState<TransferPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ids = {
    receiptNo: receiptNo.trim(),
    toHoldingNo: toHoldingNo.trim(),
    ...(mode === "notice" ? { toDemandNo: toDemandNo.trim() } : { toDemandNo: null, backdateMonth: month || null }),
  };

  async function check() {
    setError(null);
    setPreview(null);
    setBusy(true);
    try {
      setPreview(await previewTransfer(ids));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not check.");
    } finally {
      setBusy(false);
    }
  }
  async function send() {
    setBusy(true);
    setError(null);
    try {
      await submitTransfer({ ...ids, reason: reason.trim() });
      onSent(`Transfer of receipt ${ids.receiptNo} to holding ${preview?.to.holdingNo} sent to the Municipal Commissioner for approval.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not send.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-4">
      <ol className="list-decimal space-y-1 pl-5 text-sm text-slate-600">
        <li>
          Either use a demand notice of the <b>correct</b> holding - its notice of the time of the payment can be used even if later
          reminders have superseded it - or, when it had no notice then, choose a <b>backdated notice</b> for a month up to the month of the
          payment (leave the month blank for the payment&apos;s own month). Its amount is worked out as of that month; the notice is made
          when the Municipal Commissioner approves and is settled by the receipt at once.
        </li>
        <li>The transfer is allowed only when the notice amount equals the receipt amount exactly.</li>
      </ol>
      <div className="flex flex-wrap items-end gap-2">
        <label className="text-sm text-slate-700">
          Receipt (bill) number
          <input
            value={receiptNo}
            onChange={(e) => {
              setReceiptNo(e.target.value);
              setPreview(null);
            }}
            className={`${input} mt-1 block w-40`}
          />
        </label>
        <label className="text-sm text-slate-700">
          Correct holding number
          <input
            value={toHoldingNo}
            onChange={(e) => {
              setToHoldingNo(e.target.value);
              setPreview(null);
            }}
            className={`${input} mt-1 block w-44`}
          />
        </label>
        <fieldset className="text-sm text-slate-700">
          <legend className="sr-only">Notice of the correct holding</legend>
          <div className="mb-1 flex gap-3">
            {(
              [
                ["notice", "Existing notice"],
                ["backdate", "Backdated notice"],
              ] as const
            ).map(([m, l]) => (
              <label key={m} className="flex items-center gap-1">
                <input
                  type="radio"
                  name="noticeMode"
                  checked={mode === m}
                  onChange={() => {
                    setMode(m);
                    setPreview(null);
                  }}
                />
                {l}
              </label>
            ))}
          </div>
          {mode === "notice" ? (
            <input
              value={toDemandNo}
              onChange={(e) => {
                setToDemandNo(e.target.value);
                setPreview(null);
              }}
              aria-label="Its demand notice number"
              placeholder="Demand notice no."
              className={`${input} block w-44`}
            />
          ) : (
            <input
              type="month"
              value={month}
              onChange={(e) => {
                setMonth(e.target.value);
                setPreview(null);
              }}
              aria-label="Month to backdate the notice to"
              title="Leave blank for the month the payment was made"
              className={`${input} block w-44`}
            />
          )}
        </fieldset>
        <button
          onClick={check}
          disabled={busy || !ids.receiptNo || !ids.toHoldingNo || (mode === "notice" && !ids.toDemandNo)}
          className="inline-flex items-center gap-1.5 rounded-md bg-nnm-blue px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
        >
          {busy && !preview ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />} Check
        </button>
      </div>
      {error && (
        <div role="alert" className="flex items-start gap-2 rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" /> {error}
        </div>
      )}
      {preview && (
        <>
          <p className="text-sm">
            Receipt <b>{preview.receipt.receiptNo}</b> - {inr(preview.receipt.amount)} by {preview.receipt.paymentMode}
            {preview.receipt.instrumentNo ? ` (${preview.receipt.instrumentNo})` : ""}, paid on {dt(preview.receipt.date)}
          </p>
          <div className="grid items-stretch gap-3 sm:grid-cols-[1fr_auto_1fr]">
            <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm">
              <p className="text-xs font-semibold uppercase text-red-700">Wrongly credited</p>
              <p className="font-mono font-semibold">{preview.from.holdingNo}</p>
              <p>
                {preview.from.ownerName} · Ward {preview.from.ward ?? "-"} · {preview.from.areaSqft ?? "-"} sq ft
              </p>
              <p className="mt-1">
                Paid till: {preview.from.taxPaidTillYear ?? "-"} → <b>{preview.from.paidTillAfter ?? "-"}</b>
              </p>
              <p className="mt-1 text-xs text-red-800">
                Its notice from the wrong entry is cancelled. Correct its details, then generate a fresh notice.
              </p>
            </div>
            <ArrowRight className="hidden h-6 w-6 self-center text-slate-400 sm:block" />
            <div className="rounded-lg border border-green-200 bg-green-50 p-3 text-sm">
              <p className="text-xs font-semibold uppercase text-green-700">Correct holding</p>
              <p className="font-mono font-semibold">{preview.to.holdingNo}</p>
              <p>
                {preview.to.ownerName} · Ward {preview.to.ward ?? "-"} · {preview.to.areaSqft ?? "-"} sq ft
              </p>
              {preview.to.noticeNo ? (
                <p className="mt-1">
                  Notice {preview.to.noticeNo}: {inr(preview.to.noticeAmount)} - settled by this receipt
                </p>
              ) : (
                <div className="mt-1">
                  <p>
                    Backdated notice as of <b>{preview.to.backdateLabel}</b>: {inr(preview.to.noticeAmount)} - made on approval and settled
                    by this receipt
                  </p>
                  {preview.to.breakdown && (
                    <p className="mt-0.5 text-xs text-slate-600">
                      Current year {inr(preview.to.breakdown.currentYearTax)}
                      {preview.to.breakdown.rebate ? `, rebate ${inr(preview.to.breakdown.rebate)}` : ""}
                      {preview.to.breakdown.lateFee ? `, late fee ${inr(preview.to.breakdown.lateFee)}` : ""} · arrears{" "}
                      {inr(preview.to.breakdown.arrears)}
                      {preview.to.breakdown.arrearsPenalty ? ` + penalty ${inr(preview.to.breakdown.arrearsPenalty)}` : ""} · other charges{" "}
                      {inr(preview.to.breakdown.otherCharges)}
                    </p>
                  )}
                </div>
              )}
              <p className="mt-1">
                Paid till: {preview.to.taxPaidTillYear ?? "-"} → <b>{preview.to.paidTillAfter ?? "-"}</b>
              </p>
            </div>
          </div>
          <label className="block text-sm text-slate-700">
            Reason (kept on record)
            <textarea
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              rows={2}
              maxLength={1000}
              placeholder="e.g. Holding no. typed 480 instead of 408 at the counter; owner of 480 came forward."
              className={`${input} mt-1 block w-full`}
            />
          </label>
          <button
            onClick={send}
            disabled={busy || reason.trim().length < 10}
            className="inline-flex items-center gap-1.5 rounded-md bg-nnm-blue px-5 py-2 text-sm font-semibold text-white disabled:opacity-50"
          >
            {busy && <Loader2 className="h-4 w-4 animate-spin" />} Send to the Municipal Commissioner
          </button>
        </>
      )}
    </div>
  );
}

function TransferCard({ t, isComm, onDone }: { t: ReceiptTransfer; isComm: boolean; onDone: (msg: string) => void }) {
  const [mode, setMode] = useState<"approve" | "reject" | null>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function decide() {
    setBusy(true);
    setError(null);
    try {
      if (mode === "approve") {
        const r = await approveTransfer(t.id, text);
        onDone(
          `Receipt ${t.receipt_no} moved to ${r.toHoldingNo} (paid till ${r.toPaidTill}). ${r.fromHoldingNo} is back to paid till ${r.fromPaidTill ?? "-"} - correct its details and generate a fresh notice.`,
        );
      } else {
        await rejectTransfer(t.id, text);
        onDone(`Transfer of receipt ${t.receipt_no} rejected.`);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save.");
    } finally {
      setBusy(false);
    }
  }
  const badge =
    t.status === "pending"
      ? "bg-amber-100 text-amber-800"
      : t.status === "approved"
        ? "bg-green-100 text-green-800"
        : "bg-slate-200 text-slate-700";
  return (
    <div className="space-y-2 rounded-xl border border-slate-200 bg-white p-4 text-sm">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <p>
          Receipt <b>{t.receipt_no}</b> - {inr(t.amount)} ({t.payment_mode ?? "-"}, {dt(t.txn_date)})
        </p>
        <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${badge}`}>
          {t.status === "pending" ? "Waiting for the Municipal Commissioner" : t.status === "approved" ? "Transferred" : "Rejected"}
        </span>
      </div>
      <p className="flex flex-wrap items-center gap-2">
        <span className="font-mono font-semibold text-red-700">{t.from_holding_no}</span>
        <span className="text-xs text-slate-500">
          ({t.from_owner ?? "-"}, ward {t.from_ward ?? "-"}, {t.from_area ?? "-"} sq ft)
        </span>
        <ArrowRight className="h-4 w-4 text-slate-400" />
        <span className="font-mono font-semibold text-green-700">{t.to_holding_no}</span>
        <span className="text-xs text-slate-500">
          ({t.to_owner ?? "-"}, ward {t.to_ward ?? "-"}, {t.to_area ?? "-"} sq ft) -{" "}
          {t.to_demand_no ? `notice ${t.to_demand_no}` : "backdated notice"}
          {t.backdate_month ? ` (backdated to ${monthName(t.backdate_month)}${t.to_demand_no ? "" : ", made on approval"})` : ""}
        </span>
      </p>
      <p>
        <span className="text-slate-500">Reason:</span> {t.reason}
      </p>
      <p className="text-xs text-slate-500">
        Entered by {t.entered_by_name} on {dt(t.entered_at)}
        {t.decided_by_name ? ` · ${t.status === "approved" ? "Approved" : "Rejected"} by ${t.decided_by_name} on ${dt(t.decided_at)}` : ""}
        {t.status === "approved" && t.from_paid_till_after
          ? ` · ${t.from_holding_no} paid till ${t.from_paid_till_before} → ${t.from_paid_till_after}`
          : ""}
      </p>
      {t.decision_remarks && (
        <p>
          <span className="text-slate-500">{t.status === "rejected" ? "Reason for rejecting:" : "Remarks:"}</span> {t.decision_remarks}
        </p>
      )}
      {error && <p className="text-red-700">{error}</p>}
      {isComm && t.status === "pending" && (
        <div className="space-y-2 border-t border-slate-100 pt-3">
          {!mode ? (
            <div className="flex gap-2">
              <button
                onClick={() => setMode("approve")}
                className="inline-flex items-center gap-1.5 rounded-md bg-green-600 px-4 py-2 font-semibold text-white"
              >
                <CheckCircle2 className="h-4 w-4" /> Approve transfer
              </button>
              <button
                onClick={() => setMode("reject")}
                className="inline-flex items-center gap-1.5 rounded-md border border-red-300 px-4 py-2 font-semibold text-red-700"
              >
                <XCircle className="h-4 w-4" /> Reject
              </button>
            </div>
          ) : (
            <>
              <textarea
                value={text}
                onChange={(e) => setText(e.target.value)}
                rows={2}
                placeholder={mode === "approve" ? "Remarks (optional)" : "Reason for rejecting (required)"}
                className={`${input} w-full`}
              />
              <div className="flex gap-2">
                <button
                  onClick={decide}
                  disabled={busy || (mode === "reject" && text.trim().length < 3)}
                  className={`inline-flex items-center gap-1.5 rounded-md px-4 py-2 font-semibold text-white disabled:opacity-50 ${mode === "approve" ? "bg-green-600" : "bg-red-600"}`}
                >
                  {busy && <Loader2 className="h-4 w-4 animate-spin" />}
                  {mode === "approve" ? "Confirm transfer" : "Confirm rejection"}
                </button>
                <button onClick={() => setMode(null)} className="rounded-md border border-slate-300 px-4 py-2">
                  Cancel
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}

export default function ReceiptTransfersPage() {
  const admin = useAdminGuard();
  const [status, setStatus] = useState<"pending" | "approved" | "rejected" | "">("pending");
  const [list, setList] = useState<ReceiptTransfer[] | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    if (!admin || !ROLES.includes(admin.role)) return;
    setList(null);
    fetchTransfers(status || undefined)
      .then((r) => setList(r.transfers))
      .catch((e) => setError(e instanceof Error ? e.message : "Could not load."));
  }, [admin, status, reload]);

  if (!admin) return null;
  if (!ROLES.includes(admin.role))
    return (
      <div className="min-h-screen bg-slate-50">
        <AdminHeader admin={admin} />
        <p className="mx-auto max-w-4xl px-4 py-10 text-slate-600">This page is not available for your login.</p>
      </div>
    );
  const done = (msg: string) => {
    setNotice(msg);
    setShowForm(false);
    setStatus(admin.role === "commissioner" ? "approved" : "pending");
    setReload((n) => n + 1);
  };

  return (
    <div className="min-h-screen bg-slate-50">
      <AdminHeader admin={admin} />
      <main className="mx-auto max-w-4xl space-y-4 px-4 py-8">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Receipt Transfer to the Correct Holding</h1>
          <p className="mt-1 text-sm text-slate-600">
            When a payment was taken against a wrong holding number, the same receipt is moved to the correct holding, where it settles that
            holding&apos;s demand notice. The wrongly credited holding goes back to unpaid. The Tax Daroga enters the transfer; the
            Municipal Commissioner approves.
          </p>
        </div>
        {notice && <div className="rounded-md border border-green-200 bg-green-50 p-3 text-sm font-medium text-green-800">{notice}</div>}
        {admin.role === "tax_daroga" &&
          (showForm ? (
            <TransferForm onSent={done} />
          ) : (
            <button onClick={() => setShowForm(true)} className="rounded-md bg-nnm-blue px-4 py-2 text-sm font-semibold text-white">
              + New receipt transfer
            </button>
          ))}
        <div className="flex flex-wrap gap-2">
          {(
            [
              ["pending", admin.role === "commissioner" ? "Waiting for your approval" : "Waiting for approval"],
              ["approved", "Transferred"],
              ["rejected", "Rejected"],
              ["", "All"],
            ] as const
          ).map(([s, l]) => (
            <button
              key={s}
              onClick={() => setStatus(s)}
              className={`rounded-md px-3 py-1.5 text-xs font-semibold ${status === s ? "bg-slate-800 text-white" : "border border-slate-300 bg-white text-slate-600"}`}
            >
              {l}
            </button>
          ))}
        </div>
        {error && <p className="text-sm text-red-700">{error}</p>}
        {!list ? (
          <Loader2 className="h-5 w-5 animate-spin text-slate-400" />
        ) : list.length === 0 ? (
          <p className="rounded-xl border border-slate-200 bg-white p-6 text-center text-sm text-slate-400">Nothing here.</p>
        ) : (
          list.map((t) => <TransferCard key={t.id} t={t} isComm={admin.role === "commissioner"} onDone={done} />)
        )}
      </main>
    </div>
  );
}
