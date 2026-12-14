"use client";

import { useEffect, useState } from "react";
import { DeskPanel } from "@/components/admin/desk-panel";
import { fetchImportDesks, type ImportDeskCounts } from "@/lib/holding-import-api";

/**
 * Desk-wise pending work of uploaded holdings (one upload, or all open uploads), optionally of one ward: the Tax Daroga
 * reviews and proposes resolutions for held-back holdings; the Commissioner integrates reviewed holdings and approves the
 * resolutions (Dec 2026 - no City Manager / DMC step).
 */
export function ImportDeskPanel({
  batchId,
  ward,
  role,
  refreshKey,
}: {
  batchId: number | null;
  ward?: string;
  role: string;
  refreshKey?: unknown;
}) {
  const [d, setD] = useState<ImportDeskCounts | null>(null);
  useEffect(() => {
    fetchImportDesks(batchId, ward || undefined)
      .then(setD)
      .catch(() => setD(null));
  }, [batchId, ward, refreshKey]);
  if (!d) return null;
  return (
    <DeskPanel
      title={`Desk-wise pending${batchId === null ? " - all open uploads" : ""}${ward ? ` - ward ${ward}` : ""}`}
      myRole={role}
      note="Review: Tax Daroga marks holdings reviewed, the Commissioner integrates them. Held back / not uploaded: Tax Daroga proposes a resolution, the Commissioner approves."
      desks={[
        {
          desk: "Tax Daroga",
          role: "tax_daroga",
          items: [
            { label: "Holdings to review", count: d.taxDaroga.toReview },
            { label: "Held back - to propose", count: d.taxDaroga.toPropose },
            { label: "Resolutions sent back", count: d.taxDaroga.sentBack },
          ],
        },
        {
          desk: "Commissioner",
          role: "commissioner",
          items: [
            { label: "Reviewed - to integrate", count: d.commissioner.toIntegrate ?? d.cityManager.toIntegrate },
            { label: "Resolutions to approve", count: d.commissioner.cases },
          ],
        },
      ]}
    />
  );
}
