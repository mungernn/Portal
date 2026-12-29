import { getAdminToken } from "./admin-auth";

const API_BASE_URL = process.env.NEXT_PUBLIC_PROPERTY_TAX_API_URL || "http://localhost:4000/api/v1";

async function call<T>(path: string, init: RequestInit = {}, fallback = "Request failed"): Promise<T> {
  const token = getAdminToken();
  if (!token) throw new Error("Not logged in - please log in again.");
  const res = await fetch(`${API_BASE_URL}/admin/usage-reviews${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, ...(init.body ? { "Content-Type": "application/json" } : {}) },
  });
  if (!res.ok) {
    let msg = fallback;
    try {
      const b = await res.json();
      msg = b?.message || b?.error || fallback;
    } catch {
      /* keep fallback */
    }
    throw new Error(msg);
  }
  return res.json();
}

export type ReviewStatus = "pending_td" | "pending_cm" | "approved" | "no_change" | "stale";

export interface UsageReview {
  id: number;
  holding_no: string;
  floor_id: number;
  floor_label: string;
  area_sqft: number;
  from_usage: string;
  suggested_usage: string;
  rule_note: string;
  status: ReviewStatus;
  to_usage: string | null;
  flagged_at: string;
  td_by_name: string | null;
  td_at: string | null;
  td_remarks: string | null;
  cm_by_name: string | null;
  cm_at: string | null;
  cm_remarks: string | null;
  tax_before: number | null;
  tax_after: number | null;
  applied_at: string | null;
  owner_name: string;
  ward: string | null;
  address: string | null;
  current_tax: number | null;
  const_type: string | null;
  occupancy: string | null;
  estimated_tax: number | null;
}

export const fetchUsageReviews = (status: string, ward: string, q: string) =>
  call<{ reviews: UsageReview[]; counts: Partial<Record<ReviewStatus, number>>; usageTypes: { name: string; factor: number }[] }>(
    `?${new URLSearchParams({ ...(status ? { status } : {}), ...(ward ? { ward } : {}), ...(q ? { q } : {}) })}`,
    {},
    "Could not load the usage type reviews.",
  );
export const fetchUsageReviewCounts = () => call<{ pendingTd: number; pendingCm: number }>("/counts", {}, "Could not load.");
export const tdDecide = (ids: number[], decision: "change" | "no_change", usage: string | null, remarks: string) =>
  call<{ done: number; skipped: number }>(
    "/td-decide",
    { method: "POST", body: JSON.stringify({ ids, decision, usage, remarks }) },
    "Could not save the decision.",
  );
export const cmDecide = (ids: number[], approve: boolean, remarks: string) =>
  call<{ done: number; failed: { holdingNo: string; error: string }[] }>(
    "/cm-decide",
    { method: "POST", body: JSON.stringify({ ids, approve, remarks }) },
    "Could not save the decision.",
  );
