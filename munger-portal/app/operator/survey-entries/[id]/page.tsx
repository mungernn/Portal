"use client";

import { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { AlertCircle, ClipboardCheck, FileText, Loader2, MapPin } from "lucide-react";
import { OperatorHeader } from "@/components/operator-header";
import { useOperatorGuard } from "@/lib/use-operator-guard";
import { floorChangeProblem } from "@/components/floor-change-box";
import { fetchFormOptions, fetchFullProperty, type FormOptions } from "@/lib/operator-api";
import {
  AdminPropertyDetailsForm,
  propertyFormFromExisting,
  propertyFormFromProposedData,
  propertyFormToPayload,
  type AdminPropertyFormState,
} from "@/components/admin/property-details-form";
import {
  enterOperatorSurvey,
  fetchOperatorSurvey,
  operatorSurveyPhotoUrl,
  resubmitOperatorSurvey,
  type SurveyCapture,
} from "@/lib/survey-capture-api";

const MAX_PDF = 2 * 1024 * 1024;
const inputClass =
  "w-full rounded-md border border-slate-300 px-3 py-2.5 text-sm outline-none focus:ring-2 focus:ring-nnm-blue focus:ring-offset-1";

function pdfToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(",")[1] ?? "");
    r.onerror = () => reject(new Error("Could not read the PDF."));
    r.readAsDataURL(file);
  });
}

/** The counter operator enters a forwarded survey's full details from the surveyor's form, with the form's PDF. */
export default function OperatorSurveyEntryPage() {
  const operator = useOperatorGuard();
  const router = useRouter();
  const id = Number(useParams().id);

  const [capture, setCapture] = useState<SurveyCapture | null>(null);
  const [photoUrl, setPhotoUrl] = useState<string | null>(null);
  const [form, setForm] = useState<AdminPropertyFormState | null>(null);
  const [originalFloors, setOriginalFloors] = useState<AdminPropertyFormState["floors"]>([]);
  const [options, setOptions] = useState<FormOptions | null>(null);
  const [recordedPaidTill, setRecordedPaidTill] = useState<string | null>(null);
  const [notes, setNotes] = useState("");
  const [pdf, setPdf] = useState<File | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const resend = capture?.status === "entered" && capture.request_status === "reverted";
  const isMig = !!capture?.holding_no.toUpperCase().startsWith("MUNG-MIG-");

  useEffect(() => {
    if (!operator || !id) return;
    fetchFormOptions()
      .then(setOptions)
      .catch(() => setOptions(null));
    operatorSurveyPhotoUrl(id)
      .then(setPhotoUrl)
      .catch(() => setPhotoUrl(null));
    (async () => {
      try {
        const c = await fetchOperatorSurvey(id);
        setCapture(c);
        if (c.status === "entered" && c.request_status !== "reverted") {
          setLoadError("This survey has already been entered and is under review.");
          return;
        }
        const full = await fetchFullProperty(c.holding_no);
        const recorded = full.found && full.property ? propertyFormFromExisting(full.property, full.floors ?? []) : null;
        setOriginalFloors(recorded && (full.floors ?? []).length > 0 ? recorded.floors : []);
        setRecordedPaidTill(full.found && full.property ? ((full.property.tax_paid_till_year as string | null) ?? null) : null);
        if (c.status === "entered" && c.proposed_data) {
          setForm(propertyFormFromProposedData(c.proposed_data));
          setNotes(c.discrepancy_notes ?? "");
        } else {
          setForm(recorded);
          setNotes(
            `Surveyed by ${c.captured_by_name}; details entered from the survey form.${c.remarks ? ` Surveyor's remarks: ${c.remarks}` : ""}`,
          );
        }
      } catch (e) {
        setLoadError(e instanceof Error ? e.message : "Could not load this survey.");
      }
    })();
  }, [operator, id]);

  async function submit() {
    if (!form || !capture) return;
    setError(null);
    if (!notes.trim()) return setError("Write a short note on the survey.");
    const floorProblem = floorChangeProblem(originalFloors, form.floors, form.floorChange);
    if (floorProblem) return setError(floorProblem);
    if (!form.aadhaarNumber.trim() && !form.ownerDeceased && !form.aadhaarRefused)
      return setError("The holding owner's Aadhaar number is required (or tick that the owner has died / does not agree to give Aadhaar).");
    if (!resend && !pdf) return setError("Upload the PDF of the survey form filled by the surveyor.");
    if (pdf && pdf.size > MAX_PDF) return setError("The PDF is larger than 2 MB - scan it at a lower resolution.");
    if (pdf && pdf.type && pdf.type !== "application/pdf") return setError("The survey form must be a PDF.");
    setBusy(true);
    try {
      const input = {
        notes: notes.trim(),
        proposedData: propertyFormToPayload(form),
        surveyFormPdfBase64Data: pdf ? await pdfToBase64(pdf) : null,
        surveyFormPdfMimeType: pdf ? "application/pdf" : null,
      };
      if (resend) await resubmitOperatorSurvey(id, input);
      else await enterOperatorSurvey(id, input);
      router.push("/operator/survey-entries");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not send it.");
      setBusy(false);
    }
  }

  if (!operator) return <div className="flex min-h-screen items-center justify-center text-sm text-slate-400">Loading…</div>;

  return (
    <div className="min-h-screen bg-slate-50">
      <OperatorHeader operator={operator} />
      <main className="mx-auto max-w-3xl space-y-6 px-6 py-10">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-semibold text-slate-900">
            <ClipboardCheck className="h-6 w-6" /> {resend ? "Correct & Resend Survey" : "Enter Survey Details"}
          </h1>
          {capture && (
            <p className="text-sm text-slate-500">
              <span className="font-mono">{capture.holding_no}</span> - {capture.owner_name} · Ward {capture.ward ?? "-"}
              {capture.old_holding_no ? ` · old holding ${capture.old_holding_no}` : ""}
            </p>
          )}
        </div>

        {loadError && (
          <div role="alert" className="flex items-center gap-2 rounded-md border border-red-200 bg-red-50 p-4 text-sm text-red-700">
            <AlertCircle className="h-4 w-4 shrink-0" /> {loadError}
          </div>
        )}

        {capture && (
          <div className="grid gap-4 rounded-xl border border-slate-200 bg-white p-5 sm:grid-cols-[160px_1fr]">
            {photoUrl ? (
              <a href={photoUrl} target="_blank" rel="noreferrer">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={photoUrl} alt="Holding photo by the surveyor" className="h-40 w-40 rounded-md object-cover" />
              </a>
            ) : (
              <div className="flex h-40 w-40 items-center justify-center rounded-md bg-slate-100 text-xs text-slate-400">No photo</div>
            )}
            <div className="space-y-1.5 text-sm">
              <p className="font-semibold text-slate-800">From the surveyor</p>
              <p className="text-slate-600">
                {capture.captured_by_name} ({capture.captured_by_role === "mig_surveyor" ? "MIG Surveyor" : "Tax Surveyor"}),{" "}
                {new Date(capture.captured_at).toLocaleString("en-IN", {
                  timeZone: "Asia/Kolkata",
                  dateStyle: "medium",
                  timeStyle: "short",
                })}
              </p>
              <a
                href={`https://www.google.com/maps?q=${capture.gps_lat},${capture.gps_lng}`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 font-medium text-nnm-blue underline"
              >
                <MapPin className="h-4 w-4" /> {Number(capture.gps_lat).toFixed(6)}, {Number(capture.gps_lng).toFixed(6)}
                {capture.gps_accuracy_m != null && <span className="text-xs text-slate-500"> (±{capture.gps_accuracy_m} m)</span>}
              </a>
              {capture.remarks && <p className="text-slate-600">Remarks: {capture.remarks}</p>}
            </div>
          </div>
        )}

        {resend && capture?.revert_comment && (
          <div className="rounded-md border border-orange-200 bg-orange-50 p-4 text-sm text-orange-800">
            <span className="font-semibold">Sent back{capture.reverted_by ? ` by ${capture.reverted_by}` : ""}:</span>{" "}
            {capture.revert_comment}
          </div>
        )}

        {!form && !loadError ? (
          <Loader2 className="h-5 w-5 animate-spin text-slate-400" />
        ) : form && !loadError ? (
          <>
            <div className="rounded-xl border border-slate-200 bg-white p-6">
              <h2 className="mb-4 text-sm font-semibold text-slate-800">Holding details, as on the survey form</h2>
              <AdminPropertyDetailsForm
                form={form}
                onChange={setForm}
                originalFloors={originalFloors}
                usageTypes={options?.usageTypes ?? []}
                solidWasteChargeTypes={options?.solidWasteChargeTypes ?? []}
                taxPaidTill={{
                  recorded: recordedPaidTill,
                  editable: !recordedPaidTill || (isMig && !form.receiptRefused),
                  hint: isMig ? "As written on the survey form from the old receipt." : undefined,
                }}
              />
              {isMig && (
                <label className="mt-4 flex items-start gap-2 text-sm text-slate-700">
                  <input
                    type="checkbox"
                    className="mt-0.5 h-4 w-4"
                    checked={form.receiptRefused}
                    onChange={(e) => setForm({ ...form, receiptRefused: e.target.checked })}
                  />
                  <span>
                    The owner did not give the old receipt
                    <span className="block text-xs text-slate-500">
                      Otherwise choose &quot;Tax paid till&quot; above as written on the survey form.
                    </span>
                  </span>
                </label>
              )}
            </div>

            <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-6">
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-slate-600">Note (required)</span>
                <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={3} className={inputClass} />
              </label>
              <label className="block">
                <span className="mb-1 flex items-center gap-1.5 text-xs font-medium text-slate-600">
                  <FileText className="h-4 w-4" /> PDF of the survey form filled by the surveyor{" "}
                  {resend ? "(optional - the earlier one is kept)" : "(required, up to 2 MB)"}
                </span>
                <input
                  type="file"
                  accept="application/pdf"
                  aria-label="Survey form PDF"
                  onChange={(e) => setPdf(e.target.files?.[0] ?? null)}
                  className="text-sm"
                />
              </label>
            </div>

            {error && (
              <div role="alert" className="flex items-center gap-2 rounded-md border border-red-200 bg-red-50 p-4 text-sm text-red-700">
                <AlertCircle className="h-4 w-4 shrink-0" /> {error}
              </div>
            )}
            <button
              onClick={submit}
              disabled={busy}
              className="w-full rounded-md bg-nnm-blue px-4 py-3 text-sm font-semibold text-white hover:bg-nnm-blue-dark disabled:opacity-60"
            >
              {busy ? "Sending…" : resend ? "Resend to the Tax Daroga" : "Send to the Tax Daroga"}
            </button>
            <p className="text-center text-xs text-slate-500">Tax Daroga → City Manager → DMC</p>
          </>
        ) : null}
      </main>
    </div>
  );
}
