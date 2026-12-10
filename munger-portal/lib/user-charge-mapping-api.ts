import { getAdminToken } from "./admin-auth";

const API_BASE_URL = process.env.NEXT_PUBLIC_PROPERTY_TAX_API_URL || "http://localhost:4000/api/v1";

function headers(json = false): HeadersInit {
  const token = getAdminToken();
  return { ...(json ? { "Content-Type": "application/json" } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) };
}

export interface UserTypeInUse {
  /** As stored; "" = no type entered. */
  type: string;
  holdings: number;
  status: "current" | "old" | "unknown";
  suggestion: string | null;
  monthlyRate: number | null;
}

export interface UserChargeRun {
  id: string;
  started_by: string;
  status: "running" | "completed" | "failed" | "interrupted";
  started_at: string;
  finished_at: string | null;
  total: number | null;
  processed: number;
  failed: number;
  errors: { holdingNo: string; message: string }[];
  message: string | null;
}

export interface UserChargeMappingOverview {
  categories: { name: string; monthly: number }[];
  types: UserTypeInUse[];
  staleNoticeHoldings: number;
  refreshRunning: boolean;
  runs: UserChargeRun[];
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${API_BASE_URL}${path}`, {
    method,
    headers: headers(body !== undefined),
    body: body !== undefined ? JSON.stringify(body) : undefined,
    cache: "no-store",
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Request failed.");
  return data as T;
}

export const fetchUserChargeMapping = () => call<UserChargeMappingOverview>("GET", "/admin/user-charge-mapping");

export const applyUserChargeMapping = (mappings: { from: string; to: string }[]) =>
  call<{
    changed: number;
    perType: { from: string; to: string; holdings: number; changed: number }[];
    staleNoticeHoldings: number;
    reissueStarted: boolean;
  }>("POST", "/admin/user-charge-mapping/apply", { mappings });

export const reissueUserChargeNotices = () =>
  call<{ staleNoticeHoldings: number; reissueStarted: boolean }>("POST", "/admin/user-charge-mapping/reissue-notices");
