"use client";

import { useEffect, useState } from "react";
import { Loader2, Lock } from "lucide-react";
import { specFor } from "@/components/operator/instrument-fields";
import { BANK_NAMES, reconciliationRule } from "@/lib/payment-modes";
import { correctPaymentDetails, fetchPaymentDetailCorrections, type InstrumentRow, type PaymentDetailCorrection } from "@/lib/admin-api";

const inputClass = "w-full rounded-md border border-slate-300 px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-nnm-blue";
const OTHER = "Other";

/** Older stored names shown as today's mode. */
function canonicalMode(mode: string): string {
  const m = mode.trim().toLowerCase();
  if (m === "dd") return "Demand Draft";
  if (m === "online / upi") return "UPI";
  return mode;
}

/** dd-mm-yyyy (as listed) -> yyyy-mm-dd for the date input. */
const toIso = (dmy: string | null) => (dmy && /^\d{2}-\d{2}-\d{4}$/.test(dmy) ? dmy.split("-").reverse().join("-") : "");

/**
 * Project Manager: corrects the details of a card / UPI / online banking / cheque / DD payment found wrong during
 * reconciliation. The amount is shown locked and is never sent.
 */
export function PaymentDetailCorrectionForm({ row, onDone, onCancel }: { row: InstrumentRow; onDone: () => void; onCancel: () => void }) {
  const current = canonicalMode(row.paymentMode);
  const modes = reconciliationRule(current) === "hold" ? ["Cheque", "Demand Draft"] : ["Card", "UPI", "Online Banking"];
  const knownBank = row.bankName && (BANK_NAMES as readonly string[]).includes(row.bankName);
  const [mode, setMode] = useState(modes.includes(current) ? current : modes[0]!);
  const [bankChoice, setBankChoice] = useState(row.bankName ? (knownBank ? row.bankName : OTHER) : "");
  const [otherBank, setOtherBank] = useState(row.bankName && !knownBank ? row.bankName : "");
  const [branch, setBranch] = useState(row.branchName ?? "");
  const [no, setNo] = useState(row.instrumentNo ?? "");
  const [date, setDate] = useState(toIso(row.instrumentDate));
  const [cardType, setCardType] = useState(row.cardType ?? "");
  const [holder, setHolder] = useState(row.cardHolderName ?? "");
  const [last4, setLast4] = useState((row.cardLast4 ?? "").trim());
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const spec = specFor(mode);
  const today = new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);

  async function save() {
    setError(null);
    if (reason.trim().length < 3) {
      setError("Give the reason for the correction (e.g. UTR as per bank statement).");
      return;
    }
    setSaving(true);
    try {
      const bank = bankChoice === OTHER ? otherBank.trim() : bankChoice;
      await correctPaymentDetails(row.receiptNo, {
        paymentMode: mode === current ? row.paymentMode : mode,
        instrumentNo: spec.no ? no.trim() || null : null,
        instrumentDate: spec.date ? date || null : null,
        bankName: spec.bank ? bank || null : null,
        branchName: spec.branch ? branch.trim() || null : null,
        cardType: spec.card ? cardType.trim() || null : null,
        cardHolderName: spec.card ? holder.trim() || null : null,
        cardLast4: spec.card ? last4.trim() || null : null,
        reason: reason.trim(),
      });
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the correction.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50 p-3">
      <p className="mb-3 flex items-center gap-1.5 text-xs text-slate-600">
        <Lock className="h-3.5 w-3.5" />
        Amount paid ₹{Number(row.amountReceivedActual ?? row.amount).toLocaleString("en-IN")} - cannot be changed. Correct only the details
        below.
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-xs font-medium text-slate-600">
          Payment mode
          <select value={mode} onChange={(e) => setMode(e.target.value)} className={inputClass}>
            {modes.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
        </label>
        {spec.no && (
          <label className="text-xs font-medium text-slate-600">
            {spec.no.label}
            {spec.no.required ? " *" : ""}
            <input value={no} onChange={(e) => setNo(e.target.value)} maxLength={50} className={inputClass} />
          </label>
        )}
        {spec.date && (
          <label className="text-xs font-medium text-slate-600">
            {spec.date.label}
            {spec.date.required ? " *" : ""}
            <input type="date" value={date} max={today} onChange={(e) => setDate(e.target.value)} className={inputClass} />
          </label>
        )}
        {spec.bank && (
          <label className="text-xs font-medium text-slate-600">
            Bank{spec.bank === "required" ? " *" : ""}
            <select value={bankChoice} onChange={(e) => setBankChoice(e.target.value)} className={inputClass}>
              <option value="">-</option>
              {BANK_NAMES.map((b) => (
                <option key={b} value={b}>
                  {b}
                </option>
              ))}
              <option value={OTHER}>Other</option>
            </select>
            {bankChoice === OTHER && (
              <input
                value={otherBank}
                onChange={(e) => setOtherBank(e.target.value)}
                placeholder="Bank name"
                maxLength={50}
                className={`${inputClass} mt-1`}
              />
            )}
          </label>
        )}
        {spec.branch && (
          <label className="text-xs font-medium text-slate-600">
            Branch
            <input value={branch} onChange={(e) => setBranch(e.target.value)} maxLength={50} className={inputClass} />
          </label>
        )}
        {spec.card && (
          <>
            <label className="text-xs font-medium text-slate-600">
              Card holder name *
              <input value={holder} onChange={(e) => setHolder(e.target.value)} maxLength={50} className={inputClass} />
            </label>
            <label className="text-xs font-medium text-slate-600">
              Last 4 digits of the card *
              <input
                value={last4}
                onChange={(e) => setLast4(e.target.value.replace(/\D/g, "").slice(0, 4))}
                inputMode="numeric"
                className={inputClass}
              />
            </label>
            <label className="text-xs font-medium text-slate-600">
              Card type
              <input
                value={cardType}
                onChange={(e) => setCardType(e.target.value)}
                maxLength={20}
                placeholder="e.g. Debit / Credit / RuPay"
                className={inputClass}
              />
            </label>
          </>
        )}
        <label className="text-xs font-medium text-slate-600 sm:col-span-2">
          Reason for the correction *
          <input
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            maxLength={300}
            placeholder="e.g. UTR number as per bank statement dated 10-12-2026"
            className={inputClass}
          />
        </label>
      </div>
      {error && <p className="mt-2 text-xs text-red-700">{error}</p>}
      <div className="mt-3 flex gap-2">
        <button
          onClick={save}
          disabled={saving}
          className="inline-flex items-center gap-2 rounded-md bg-nnm-blue px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-60"
        >
          {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
          Save correction
        </button>
        <button onClick={onCancel} className="rounded-md border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700">
          Back
        </button>
      </div>
    </div>
  );
}

/** The corrections made to one receipt's payment details, newest first. */
export function PaymentDetailCorrectionHistory({ receiptNo }: { receiptNo: string }) {
  const [data, setData] = useState<{ labels: Record<string, string>; corrections: PaymentDetailCorrection[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    fetchPaymentDetailCorrections(receiptNo)
      .then(setData)
      .catch((err) => setError(err instanceof Error ? err.message : "Could not load."));
  }, [receiptNo]);
  if (error) return <p className="mt-2 text-xs text-red-700">{error}</p>;
  if (!data) return <p className="mt-2 text-xs text-slate-400">Loading…</p>;
  return (
    <ul className="mt-2 space-y-2 text-xs">
      {data.corrections.map((c) => (
        <li key={c.id} className="rounded-md border border-slate-200 bg-slate-50 p-2">
          <div className="font-medium text-slate-700">
            {c.correctedAt} · {c.correctedBy} [ID {c.correctedById ?? "-"}] · {c.reason}
          </div>
          <ul className="mt-1 text-slate-600">
            {Object.entries(c.changes).map(([k, v]) => (
              <li key={k}>
                {data.labels[k] ?? k}: <span className="line-through">{v.from ?? "(blank)"}</span> → <b>{v.to ?? "(blank)"}</b>
              </li>
            ))}
          </ul>
        </li>
      ))}
    </ul>
  );
}
