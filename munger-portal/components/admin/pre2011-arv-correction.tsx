"use client";

import { useEffect, useState } from "react";
import { AlertCircle, CheckCircle2, FileText, Loader2, Search, Upload, XCircle } from "lucide-react";
import { blobToBase64, prepareUpload } from "@/lib/upload-limits";
import { ArvPartsEditor, arvPartsProblem, type ArvPart } from "@/components/admin/arv-parts-editor";
import {
  approveCorrection,
  fetchCorrectionHolding,
  fetchCorrections,
  openCorrectionProof,
  rejectCorrection,
  submitCorrection,
  type Correction,
  type CorrectionLookup,
  type CorrectionPeriod,
  type ProofUpload,
} from "@/lib/pre2011-arv-api";

const inr = (n: number | null | undefined) =>
  n === null || n === undefined ? "-" : `₹${n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const yr = (y: number) => `${y}-${String((y + 1) % 100).padStart(2, "0")}`;
const dmy = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }) : "-";
const input = "rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-nnm-blue focus:outline-none";
const PROOF_LABEL = { office_order: "Office order", demand_register: "Demand register photo" } as const;

/** The corrected periods of one correction, old against new. */
function LinesTable({ c }: { c: Correction }) {
  const change = c.lines.reduce((s, l) => s + l.pendingChange, 0);
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="bg-slate-50 text-xs text-slate-500">
          <tr>
            <th className="px-3 py-2 text-left">Period</th>
            <th className="px-3 py-2 text-right">ARV on record</th>
            <th className="px-3 py-2 text-right">Corrected ARV</th>
            <th className="px-3 py-2 text-right">Tax a year (old → new)</th>
            <th className="px-3 py-2 text-right">Years</th>
            <th className="px-3 py-2 text-right">Unpaid years</th>
            <th className="px-3 py-2 text-right">Change in arrear</th>
          </tr>
        </thead>
        <tbody>
          {c.lines.map((l) => (
            <tr key={`${l.period}-${l.fromYear ?? ""}`} className="border-t border-slate-100">
              <td className="px-3 py-1.5">
                {l.label ?? l.period}
                {l.label && l.label !== l.period && <span className="block text-xs text-slate-400">{l.period}</span>}
              </td>
              <td className="px-3 py-1.5 text-right">{l.oldArvVaries ? <span className="text-slate-500">varies</span> : inr(l.oldArv)}</td>
              <td className="px-3 py-1.5 text-right font-semibold">{inr(l.newArv)}</td>
              <td className="px-3 py-1.5 text-right">
                {l.oldArvVaries ? "varies" : inr(l.oldAnnualTax)} → <b>{inr(l.newAnnualTax)}</b>{" "}
                <span className="text-xs text-slate-400">({l.newRatePercent}%)</span>
              </td>
              <td className="px-3 py-1.5 text-right">
                {l.years}{" "}
                <span className="text-xs text-slate-400">
                  ({yr(l.startYear)} to {yr(l.closingYear)})
                </span>
              </td>
              <td className="px-3 py-1.5 text-right">{l.pendingYears}</td>
              <td
                className={`px-3 py-1.5 text-right font-semibold ${l.pendingChange > 0 ? "text-red-700" : l.pendingChange < 0 ? "text-green-700" : ""}`}
              >
                {l.pendingChange > 0 ? "+" : ""}
                {inr(l.pendingChange)}
              </td>
            </tr>
          ))}
        </tbody>
        <tfoot className="border-t-2 border-slate-200 bg-slate-50 font-semibold">
          <tr>
            <td className="px-3 py-2" colSpan={6}>
              Change in the unpaid tax (before penalty)
            </td>
            <td className={`px-3 py-2 text-right ${change > 0 ? "text-red-700" : change < 0 ? "text-green-700" : ""}`}>
              {change > 0 ? "+" : ""}
              {inr(change)}
            </td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

function CorrectionCard({ c, isComm, onDone }: { c: Correction; isComm: boolean; onDone: (msg: string) => void }) {
  const [mode, setMode] = useState<"approve" | "reject" | null>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function decide() {
    setBusy(true);
    setError(null);
    try {
      if (mode === "approve") {
        const r = await approveCorrection(c.id, text);
        onDone(
          `Correction for ${c.holding_no} approved - the corrected ARV now applies.${r.noticesClosed ? ` ${r.noticesClosed} unpaid demand notice(s) closed; issue a fresh notice.` : ""}`,
        );
      } else {
        await rejectCorrection(c.id, text);
        onDone(`Correction for ${c.holding_no} rejected.`);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save.");
    } finally {
      setBusy(false);
    }
  }
  const badge =
    c.status === "pending"
      ? "bg-amber-100 text-amber-800"
      : c.status === "approved"
        ? "bg-green-100 text-green-800"
        : "bg-slate-200 text-slate-700";
  return (
    <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="font-mono text-sm font-semibold text-slate-900">
            {c.holding_no}{" "}
            <span className="ml-1 font-sans text-xs font-normal text-slate-500">
              Ward {c.ward ?? "-"} · {c.owner_name}
            </span>
          </p>
          <p className="text-xs text-slate-500">
            Entered by {c.entered_by_name} on {dmy(c.entered_at)}
            {c.decided_by_name
              ? ` · ${c.status === "approved" ? "Approved" : "Rejected"} by ${c.decided_by_name} on ${dmy(c.decided_at)}`
              : ""}
          </p>
        </div>
        <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${badge}`}>
          {c.status === "pending" ? "Waiting for the Municipal Commissioner" : c.status === "approved" ? "Approved" : "Rejected"}
        </span>
      </div>
      <LinesTable c={c} />
      <div className="grid gap-2 text-sm sm:grid-cols-2">
        <p>
          <span className="text-slate-500">Basis:</span> {c.basis}
        </p>
        <p>
          <span className="text-slate-500">Office order:</span> {c.office_order_no} dated{" "}
          {c.office_order_date.split("-").reverse().join("-")}
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        {(c.proofs ?? []).map((p) => (
          <button
            key={p.id}
            onClick={() => openCorrectionProof(p.id).catch((e) => setError(e instanceof Error ? e.message : "Could not open."))}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <FileText className="h-3.5 w-3.5" /> {PROOF_LABEL[p.kind]} ({p.mimeType === "application/pdf" ? "PDF" : "photo"})
          </button>
        ))}
        <span className="self-center text-xs text-slate-400">Proofs are kept permanently.</span>
      </div>
      {c.decision_remarks && (
        <p className="text-sm">
          <span className="text-slate-500">{c.status === "rejected" ? "Reason:" : "Remarks:"}</span> {c.decision_remarks}
        </p>
      )}
      {error && <p className="text-sm text-red-700">{error}</p>}
      {isComm && c.status === "pending" && (
        <div className="space-y-2 border-t border-slate-100 pt-3">
          {!mode ? (
            <div className="flex gap-2">
              <button
                onClick={() => setMode("approve")}
                className="inline-flex items-center gap-1.5 rounded-md bg-green-600 px-4 py-2 text-sm font-semibold text-white"
              >
                <CheckCircle2 className="h-4 w-4" /> Approve
              </button>
              <button
                onClick={() => setMode("reject")}
                className="inline-flex items-center gap-1.5 rounded-md border border-red-300 px-4 py-2 text-sm font-semibold text-red-700"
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
                  className={`inline-flex items-center gap-1.5 rounded-md px-4 py-2 text-sm font-semibold text-white disabled:opacity-50 ${mode === "approve" ? "bg-green-600" : "bg-red-600"}`}
                >
                  {busy && <Loader2 className="h-4 w-4 animate-spin" />}
                  {mode === "approve" ? "Confirm approval" : "Confirm rejection"}
                </button>
                <button onClick={() => setMode(null)} className="rounded-md border border-slate-300 px-4 py-2 text-sm">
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

function ProofPicker({
  label,
  value,
  onChange,
}: {
  label: string;
  value: (ProofUpload & { size: number }) | null;
  onChange: (v: (ProofUpload & { size: number }) | null) => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <div className={`rounded-lg border border-dashed p-3 ${value ? "border-green-400 bg-green-50" : "border-slate-300"}`}>
      <p className="text-sm font-semibold text-slate-800">
        {label} <span className="text-red-600">*</span>
      </p>
      <p className="mb-2 text-xs text-slate-500">PDF (up to 2 MB) or photo</p>
      <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-nnm-blue px-3 py-1.5 text-xs font-semibold text-nnm-blue">
        {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
        {value ? "Change file" : "Choose file"}
        <input
          type="file"
          accept="application/pdf,image/jpeg,image/png"
          className="hidden"
          onChange={async (e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (!f) return;
            setError(null);
            setBusy(true);
            try {
              const p = await prepareUpload(f);
              onChange({ base64: await blobToBase64(p.blob), mimeType: p.type, fileName: p.name, size: p.blob.size });
            } catch (err) {
              setError(err instanceof Error ? err.message : "Could not read the file.");
            } finally {
              setBusy(false);
            }
          }}
        />
      </label>
      {value && <p className="mt-1 text-xs text-green-800">✓ {value.fileName}</p>}
      {error && <p className="mt-1 text-xs text-red-700">{error}</p>}
    </div>
  );
}

/** Tax Daroga: correct a holding's pre-2011 ARV - the corrected ARV per period, the tax worked out, the basis and both proofs. */
function CorrectionForm({ onSaved }: { onSaved: (msg: string) => void }) {
  const [holding, setHolding] = useState("");
  const [look, setLook] = useState<CorrectionLookup | null>(null);
  // Per period, the corrected ARV in one or more parts (none = keep the period as it is).
  const [arv, setArv] = useState<Record<string, ArvPart[]>>({});
  const [basis, setBasis] = useState("");
  const [orderNo, setOrderNo] = useState("");
  const [orderDate, setOrderDate] = useState("");
  const [order, setOrder] = useState<(ProofUpload & { size: number }) | null>(null);
  const [register, setRegister] = useState<(ProofUpload & { size: number }) | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function find() {
    setError(null);
    setLook(null);
    setArv({});
    try {
      setLook(await fetchCorrectionHolding(holding));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not find the holding.");
    }
  }

  /** The tax a year on record for year y of period p. */
  const oldTax = (p: CorrectionPeriod, y: number) => p.segments.find((g) => g.fromYear <= y && y <= g.toYear)?.annualTax ?? 0;
  const rows = (look?.periods ?? []).map((p) => {
    const parts = arv[p.period] ?? [];
    const priced = parts.map((part) => {
      const v = Number(part.arv);
      const newTax = v > 0 ? Math.round(v * p.ratePercent) / 100 : null;
      const pending = p.pendingYearList.filter((y) => y >= part.from && y <= part.to);
      const change = newTax === null ? 0 : Math.round(pending.reduce((t, y) => t + newTax - oldTax(p, y), 0) * 100) / 100;
      return { part, v, newTax, change };
    });
    return { p, priced, change: priced.reduce((t, x) => t + x.change, 0) };
  });
  const lines = rows.flatMap((r) =>
    r.priced.filter((x) => x.v > 0).map((x) => ({ period: r.p.period, newArv: x.v, fromYear: x.part.from, toYear: x.part.to })),
  );
  const partsIncomplete = rows.some((r) => r.priced.some((x) => !(x.v > 0)));
  const partsProblem = rows.map((r) => arvPartsProblem(arv[r.p.period] ?? [])).find(Boolean) ?? null;
  const totalChange = rows.reduce((t, r) => t + r.change, 0);
  const missing = [
    !lines.length && "the corrected ARV for at least one period (different from the one on record)",
    partsIncomplete && "the ARV of every part you added",
    partsProblem,
    basis.trim().length < 10 && "the basis for the change",
    !orderNo.trim() && "the office order number",
    !orderDate && "the office order date",
    !order && "the office order (upload)",
    !register && "the demand register photo (upload)",
  ].filter(Boolean) as string[];

  async function submit() {
    if (!look || missing.length) return;
    setBusy(true);
    setError(null);
    try {
      await submitCorrection({
        holdingNo: look.holding.holdingNo,
        lines,
        basis: basis.trim(),
        officeOrderNo: orderNo.trim(),
        officeOrderDate: orderDate,
        officeOrder: { base64: order!.base64, mimeType: order!.mimeType, fileName: order!.fileName },
        demandRegister: { base64: register!.base64, mimeType: register!.mimeType, fileName: register!.fileName },
      });
      onSaved(`Correction for ${look.holding.holdingNo} sent to the Municipal Commissioner for approval.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not submit.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          find();
        }}
        className="flex flex-wrap items-end gap-2 rounded-xl border border-slate-200 bg-white p-4"
      >
        <label className="text-sm font-medium text-slate-700">
          Holding number
          <input
            value={holding}
            onChange={(e) => setHolding(e.target.value)}
            className={`${input} mt-1 block w-56`}
            placeholder="e.g. MNN-000888"
          />
        </label>
        <button
          disabled={!holding.trim()}
          className="inline-flex items-center gap-1.5 rounded-md bg-nnm-blue px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
        >
          <Search className="h-4 w-4" /> Find
        </button>
      </form>
      {error && (
        <div role="alert" className="flex items-center gap-2 rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700">
          <AlertCircle className="h-4 w-4 shrink-0" /> {error}
        </div>
      )}
      {look && (
        <>
          <div className="rounded-xl border border-slate-200 bg-white p-4 text-sm">
            <b className="font-mono">{look.holding.holdingNo}</b> · {look.holding.ownerName} · Ward {look.holding.ward ?? "-"} · created{" "}
            {look.holding.holdingCreationYear ?? "-"} · tax paid till {look.holding.taxPaidTillYear ?? "-"}
          </div>
          {look.pending ? (
            <p className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
              A correction for this holding is already waiting for the Municipal Commissioner&apos;s approval - see the list below.
            </p>
          ) : look.periods.length === 0 ? (
            <p className="rounded-md border border-slate-200 bg-white p-4 text-sm text-slate-500">
              This holding has no years before 2011-12.
            </p>
          ) : (
            <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-4">
              <h3 className="text-sm font-semibold text-slate-800">
                1. Corrected pre-2011 ARV - correct only the period(s) or years that are wrong; if the ARV changed within a period, add a
                part for each
              </h3>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-slate-50 text-xs text-slate-500">
                    <tr>
                      <th className="px-3 py-2 text-left">Period</th>
                      <th className="px-3 py-2 text-left">ARV on record</th>
                      <th className="px-3 py-2 text-left">Corrected ARV - by part if it changed within the period</th>
                      <th className="px-3 py-2 text-right">Change in arrear</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map(({ p, change }) => (
                      <tr key={p.period} className="border-t border-slate-100 align-top">
                        <td className="px-3 py-2">
                          {p.period}
                          <span className="block text-xs text-slate-400">
                            {yr(p.startYear)} to {yr(p.closingYear)} · {p.years} yr · {p.ratePercent}% of ARV · {p.pendingYears} unpaid
                          </span>
                        </td>
                        <td className="px-3 py-2 text-xs">
                          {p.segments.map((g) => (
                            <span key={g.fromYear} className="block whitespace-nowrap">
                              {g.fromYear === g.toYear ? yr(g.fromYear) : `${yr(g.fromYear)} to ${yr(g.toYear)}`}:{" "}
                              {g.arv === null ? <span className="text-slate-400">not on record</span> : <b>{inr(g.arv)}</b>}
                              {g.annualTax !== null && <span className="text-slate-400"> ({inr(g.annualTax)}/yr)</span>}
                            </span>
                          ))}
                        </td>
                        <td className="px-3 py-2">
                          {(arv[p.period] ?? []).length === 0 ? (
                            <button
                              type="button"
                              onClick={() => setArv({ ...arv, [p.period]: [{ from: p.startYear, to: p.closingYear, arv: "" }] })}
                              className="text-xs font-semibold text-nnm-blue hover:underline"
                            >
                              Correct this period
                            </button>
                          ) : (
                            <>
                              <ArvPartsEditor
                                spanFrom={p.startYear}
                                spanTo={p.closingYear}
                                ratePercent={p.ratePercent}
                                parts={arv[p.period] ?? []}
                                onChange={(parts) => setArv({ ...arv, [p.period]: parts })}
                                inputClass={input}
                              />
                              <button
                                type="button"
                                onClick={() => setArv({ ...arv, [p.period]: [] })}
                                className="mt-1 text-xs text-slate-500 hover:underline"
                              >
                                Keep as on record
                              </button>
                            </>
                          )}
                        </td>
                        <td
                          className={`px-3 py-2 text-right font-semibold ${change > 0 ? "text-red-700" : change < 0 ? "text-green-700" : ""}`}
                        >
                          {(arv[p.period] ?? []).length ? `${change > 0 ? "+" : ""}${inr(change)}` : "-"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot className="border-t-2 border-slate-200 bg-slate-50 font-semibold">
                    <tr>
                      <td colSpan={3} className="px-3 py-2">
                        Change in the unpaid tax (before penalty)
                      </td>
                      <td className="px-3 py-2 text-right">
                        {totalChange > 0 ? "+" : ""}
                        {inr(totalChange)}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>

              <h3 className="text-sm font-semibold text-slate-800">2. Basis for this change</h3>
              <textarea
                value={basis}
                onChange={(e) => setBasis(e.target.value)}
                rows={3}
                maxLength={2000}
                placeholder="e.g. Demand register 1998-2011, page 45 shows ARV ₹1,200; the earlier entry was misread."
                className={`${input} w-full`}
              />
              <div className="flex flex-wrap gap-3">
                <label className="text-sm text-slate-700">
                  Office order number
                  <input
                    value={orderNo}
                    onChange={(e) => setOrderNo(e.target.value)}
                    maxLength={100}
                    className={`${input} mt-1 block w-56`}
                  />
                </label>
                <label className="text-sm text-slate-700">
                  Office order date
                  <input type="date" value={orderDate} onChange={(e) => setOrderDate(e.target.value)} className={`${input} mt-1 block`} />
                </label>
              </div>

              <h3 className="text-sm font-semibold text-slate-800">3. Proof - both required, kept permanently</h3>
              <div className="grid gap-3 sm:grid-cols-2">
                <ProofPicker label="Office order" value={order} onChange={setOrder} />
                <ProofPicker label="Photo of the demand register" value={register} onChange={setRegister} />
              </div>

              {missing.length > 0 && (
                <div className="rounded-md border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                  Still needed: {missing.join("; ")}.
                </div>
              )}
              <button
                onClick={submit}
                disabled={busy || missing.length > 0}
                className="inline-flex items-center gap-1.5 rounded-md bg-nnm-blue px-5 py-2 text-sm font-semibold text-white disabled:opacity-50"
              >
                {busy && <Loader2 className="h-4 w-4 animate-spin" />} Send to the Municipal Commissioner
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

/** The "Pre-2011 ARV correction" tab: the Tax Daroga's form and the list of corrections (approved by the Commissioner). */
export function Pre2011ArvCorrectionTab({ role }: { role: string }) {
  const isTd = role === "tax_daroga";
  const isComm = role === "commissioner";
  const [status, setStatus] = useState<"pending" | "approved" | "rejected" | "">("pending");
  const [list, setList] = useState<Correction[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    setList(null);
    fetchCorrections(status || undefined)
      .then((r) => setList(r.corrections))
      .catch((e) => setError(e instanceof Error ? e.message : "Could not load."));
  }, [status, reload]);

  const done = (msg: string) => {
    setNotice(msg);
    setShowForm(false);
    setStatus("pending");
    setReload((n) => n + 1);
  };

  return (
    <div className="space-y-4">
      <p className="text-sm text-slate-600">
        For a holding whose pre-2011 ARV on record is wrong. The <b>Tax Daroga</b> enters the corrected ARV - the tax is worked out from it
        - with the basis, the office order and a photo of the demand register; the <b>Municipal Commissioner</b> approves. The corrected
        figures then apply to the holding; the old ones stay in its history. Proofs are kept permanently and cannot be deleted.
      </p>
      {notice && <div className="rounded-md border border-green-200 bg-green-50 p-3 text-sm font-medium text-green-800">{notice}</div>}
      {isTd &&
        (showForm ? (
          <CorrectionForm onSaved={done} />
        ) : (
          <button onClick={() => setShowForm(true)} className="rounded-md bg-nnm-blue px-4 py-2 text-sm font-semibold text-white">
            + New pre-2011 ARV correction
          </button>
        ))}
      <div className="flex flex-wrap gap-2">
        {(
          [
            ["pending", isComm ? "Waiting for your approval" : "Waiting for approval"],
            ["approved", "Approved"],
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
        <p className="rounded-xl border border-slate-200 bg-white p-6 text-center text-sm text-slate-400">No corrections here.</p>
      ) : (
        list.map((c) => <CorrectionCard key={c.id} c={c} isComm={isComm} onDone={done} />)
      )}
    </div>
  );
}
