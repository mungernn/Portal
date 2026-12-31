"use client";

import { useEffect, useState } from "react";
import { FileText, Loader2, MessageSquarePlus } from "lucide-react";
import { addHoldingNote, fetchHoldingNotes, openHoldingNotePdf, type HoldingNote, type NotesAs } from "@/lib/survey-capture-api";

const MAX_PDF = 2 * 1024 * 1024;
const dt = (iso: string) => new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" });

function toBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(",")[1] ?? "");
    r.onerror = () => reject(new Error("Could not read the file."));
    r.readAsDataURL(file);
  });
}

/**
 * Notes on a holding for future reference: comments with a PDF if any, added by the counter operator or the agency
 * operator (while taking a payment or otherwise); every official sees them. Kept for ever.
 */
export function HoldingNotesPanel({
  as,
  holdingNo,
  canAdd,
  receiptNo,
}: {
  as: NotesAs;
  holdingNo: string;
  canAdd: boolean;
  receiptNo?: string | null;
}) {
  const [notes, setNotes] = useState<HoldingNote[] | null>(null);
  const [adding, setAdding] = useState(false);
  const [comments, setComments] = useState("");
  const [pdf, setPdf] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    setNotes(null);
    fetchHoldingNotes(as, holdingNo)
      .then((r) => setNotes(r.notes))
      .catch(() => setNotes([]));
  }, [as, holdingNo, reload]);

  async function save() {
    setBusy(true);
    setError(null);
    try {
      if (pdf && pdf.size > MAX_PDF) throw new Error("The PDF is larger than 2 MB - scan it at a lower resolution.");
      await addHoldingNote(as, holdingNo, {
        comments: comments.trim(),
        pdfBase64Data: pdf ? await toBase64(pdf) : null,
        pdfName: pdf?.name ?? null,
        receiptNo: receiptNo ?? null,
      });
      setComments("");
      setPdf(null);
      setAdding(false);
      setReload((n) => n + 1);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save the note.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 text-sm">
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-semibold text-slate-900">Notes on this holding{notes?.length ? ` (${notes.length})` : ""}</h3>
        {canAdd && !adding && (
          <button
            onClick={() => setAdding(true)}
            className="inline-flex items-center gap-1.5 rounded-md border border-nnm-blue px-3 py-1.5 text-xs font-semibold text-nnm-blue"
          >
            <MessageSquarePlus className="h-3.5 w-3.5" /> Add note / PDF
          </button>
        )}
      </div>
      {adding && (
        <div className="space-y-2 rounded-md border border-dashed border-slate-300 p-3">
          <textarea
            value={comments}
            onChange={(e) => setComments(e.target.value)}
            rows={3}
            maxLength={4000}
            placeholder="Comments for future reference"
            aria-label="Comments"
            className="w-full rounded-md border border-slate-300 px-3 py-2"
          />
          <label className="block text-xs text-slate-600">
            PDF (optional, up to 2 MB)
            <input
              type="file"
              accept="application/pdf"
              aria-label="PDF"
              onChange={(e) => setPdf(e.target.files?.[0] ?? null)}
              className="mt-1 block text-xs"
            />
          </label>
          {receiptNo && <p className="text-xs text-slate-500">Linked to receipt {receiptNo}.</p>}
          {error && <p className="text-xs text-red-700">{error}</p>}
          <div className="flex gap-2">
            <button
              onClick={save}
              disabled={busy || comments.trim().length < 3}
              className="inline-flex items-center gap-1.5 rounded-md bg-nnm-blue px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
            >
              {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />} Save note
            </button>
            <button onClick={() => setAdding(false)} className="rounded-md border border-slate-300 px-3 py-1.5 text-xs">
              Cancel
            </button>
          </div>
        </div>
      )}
      {!notes ? (
        <Loader2 className="h-4 w-4 animate-spin text-slate-400" />
      ) : notes.length === 0 ? (
        <p className="text-xs text-slate-400">No notes yet.</p>
      ) : (
        <ul className="space-y-2">
          {notes.map((n) => (
            <li key={n.id} className="rounded-md bg-slate-50 p-2.5">
              <p className="whitespace-pre-wrap text-slate-800">{n.comments}</p>
              <p className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-slate-500">
                {n.added_by_name} ({n.added_by_role === "operator" ? "counter operator" : "agency operator"}), {dt(n.added_at)}
                {n.receipt_no && <span>· receipt {n.receipt_no}</span>}
                {n.has_pdf && (
                  <button
                    onClick={() =>
                      openHoldingNotePdf(as, holdingNo, n.id).catch((e) =>
                        setError(e instanceof Error ? e.message : "Could not open the PDF."),
                      )
                    }
                    className="inline-flex items-center gap-1 font-semibold text-nnm-blue underline"
                  >
                    <FileText className="h-3.5 w-3.5" /> {n.pdf_name ?? "PDF"}
                  </button>
                )}
              </p>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
