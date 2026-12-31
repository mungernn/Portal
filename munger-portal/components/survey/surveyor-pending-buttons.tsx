import Link from "next/link";
import { AlertTriangle } from "lucide-react";

/**
 * Red buttons at the top of a Tax Surveyor's / MIG Surveyor's dashboard, so pending surveys are expedited: the Property
 * Survey Worklist (Tax Surveyor) and the old MIG holdings of his wards still to survey (both).
 */
export function SurveyorPendingButtons({ worklist, oldMig }: { worklist?: number | null; oldMig: number | null }) {
  const items: { href: string; label: string; n: number }[] = [];
  if (worklist)
    items.push({ href: "/admin/property-survey-worklist", label: "Property Survey Worklist - holdings to survey", n: worklist });
  if (oldMig) items.push({ href: "/admin/old-records", label: "Old MIG holdings to survey", n: oldMig });
  if (!items.length) return null;
  return (
    <div className="mb-6 flex flex-wrap gap-3">
      {items.map((i) => (
        <Link
          key={i.href}
          href={i.href}
          className="inline-flex items-center gap-2 rounded-lg bg-red-600 px-4 py-3 text-sm font-semibold text-white shadow hover:bg-red-700"
        >
          <AlertTriangle className="h-5 w-5" />
          {i.label}
          <span className="rounded-full bg-white px-2 py-0.5 text-xs font-bold text-red-700">{i.n}</span>
        </Link>
      ))}
    </div>
  );
}
