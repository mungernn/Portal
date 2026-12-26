"use client";

import { Plus, X } from "lucide-react";

/** One part of an assessment period with its own ARV (the ARV changed within the period). */
export interface ArvPart {
  from: number;
  to: number;
  arv: string;
}

export const arvYearLabel = (y: number) => `${y}-${String((y + 1) % 100).padStart(2, "0")}`;
const rs = (n: number) => `₹${n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** The parts' problems the server would refuse - overlaps, From after To - so they show before sending. */
export function arvPartsProblem(parts: ArvPart[]): string | null {
  const sorted = [...parts].sort((a, b) => a.from - b.from);
  for (const p of sorted) if (p.from > p.to) return `${arvYearLabel(p.from)} is after ${arvYearLabel(p.to)}.`;
  for (let i = 1; i < sorted.length; i++)
    if (sorted[i]!.from <= sorted[i - 1]!.to)
      return `${arvYearLabel(sorted[i - 1]!.from)}-${arvYearLabel(sorted[i - 1]!.to)} and ${arvYearLabel(sorted[i]!.from)}-${arvYearLabel(sorted[i]!.to)} overlap.`;
  return null;
}

/**
 * ARV for one assessment period, in one or more parts. "ARV changed within this period" splits off the last year(s) as a
 * new part, whose years and ARV can then be set. Each part shows its yearly tax at the period's rate.
 */
export function ArvPartsEditor({
  spanFrom,
  spanTo,
  ratePercent,
  parts,
  onChange,
  inputClass,
}: {
  spanFrom: number;
  spanTo: number;
  ratePercent: number;
  parts: ArvPart[];
  onChange: (parts: ArvPart[]) => void;
  inputClass: string;
}) {
  const years = Array.from({ length: spanTo - spanFrom + 1 }, (_, i) => spanFrom + i);
  const set = (i: number, patch: Partial<ArvPart>) => onChange(parts.map((p, j) => (j === i ? { ...p, ...patch } : p)));
  function addPart() {
    const last = parts[parts.length - 1];
    if (!last) return onChange([{ from: spanFrom, to: spanTo, arv: "" }]);
    if (last.to < spanTo) return onChange([...parts, { from: last.to + 1, to: spanTo, arv: "" }]);
    if (last.from < last.to) {
      // Split the last part: its last year becomes a new part (adjust the years as needed).
      return onChange([...parts.slice(0, -1), { ...last, to: last.to - 1 }, { from: last.to, to: last.to, arv: "" }]);
    }
  }
  const canAdd = parts.length === 0 || parts[parts.length - 1]!.to < spanTo || parts[parts.length - 1]!.from < parts[parts.length - 1]!.to;
  const problem = arvPartsProblem(parts);
  // Compact inputs of its own, so a part fits on one line whatever the page's input style.
  void inputClass;
  const box = "rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm focus:border-nnm-blue focus:outline-none";
  const sel = box;
  return (
    <div className="space-y-1.5">
      {parts.map((p, i) => {
        const a = Number(p.arv);
        return (
          <div key={i} className="flex flex-nowrap items-center gap-1.5">
            {spanFrom === spanTo ? (
              <span className="text-xs text-slate-500">{arvYearLabel(spanFrom)}</span>
            ) : (
              <>
                <select value={p.from} onChange={(e) => set(i, { from: Number(e.target.value) })} className={sel} aria-label="From year">
                  {years.map((y) => (
                    <option key={y} value={y}>
                      {arvYearLabel(y)}
                    </option>
                  ))}
                </select>
                <span className="text-xs text-slate-400">to</span>
                <select value={p.to} onChange={(e) => set(i, { to: Number(e.target.value) })} className={sel} aria-label="To year">
                  {years.map((y) => (
                    <option key={y} value={y}>
                      {arvYearLabel(y)}
                    </option>
                  ))}
                </select>
              </>
            )}
            <input
              type="number"
              min="0"
              step="0.01"
              placeholder="ARV"
              value={p.arv}
              onChange={(e) => set(i, { arv: e.target.value })}
              className={`${box} w-28`}
              aria-label="ARV"
            />
            <span className="w-28 text-xs text-slate-500">{a > 0 ? `${rs((a * ratePercent) / 100)} / yr` : ""}</span>
            {parts.length > 1 && (
              <button
                type="button"
                onClick={() => onChange(parts.filter((_, j) => j !== i))}
                className="text-slate-400 hover:text-red-600"
                aria-label="Remove this part"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
        );
      })}
      {spanFrom < spanTo && canAdd && (
        <button
          type="button"
          onClick={addPart}
          className="inline-flex items-center gap-1 text-xs font-semibold text-nnm-blue hover:underline"
        >
          <Plus className="h-3.5 w-3.5" /> ARV changed within this period - add a part
        </button>
      )}
      {problem && <p className="text-xs font-medium text-red-700">{problem}</p>}
    </div>
  );
}
