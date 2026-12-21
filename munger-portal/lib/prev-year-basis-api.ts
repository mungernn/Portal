import { getAdminToken } from "./admin-auth";

const API_BASE_URL = process.env.NEXT_PUBLIC_PROPERTY_TAX_API_URL || "http://localhost:4000/api/v1";

function headers(json = false): HeadersInit {
  const token = getAdminToken();
  return { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(json ? { "Content-Type": "application/json" } : {}) };
}

async function failure(res: Response, fallback: string): Promise<string> {
  try {
    const b = await res.json();
    return b?.message || b?.error || fallback;
  } catch {
    return fallback;
  }
}

export type PrevYearBasis = "imported" | "survey";

export interface PrevYearBasisView {
  holdingNo: string;
  ownerName: string;
  ward: string | null;
  taxPaidTillYear: string | null;
  basis: PrevYearBasis;
  surveyFromYear: string;
  years: { year: string; imported: number | null; survey: number | null; used: number | null; overridden: boolean }[];
  totals: Record<PrevYearBasis, { arrear: number; penalty: number }>;
  unsettledNotices: { demandNo: string; formattedDemandNo: string; noticeDate: string; totalAmountDemanded: string }[];
  log: { basis: PrevYearBasis; reason: string; setBy: string; setAt: string }[];
}

export async function fetchPrevYearBasis(holdingNo: string): Promise<PrevYearBasisView> {
  const res = await fetch(`${API_BASE_URL}/admin/prev-year-basis/${encodeURIComponent(holdingNo.trim())}`, { headers: headers() });
  if (!res.ok) throw new Error(await failure(res, "Could not load the holding"));
  return res.json();
}

export async function savePrevYearBasis(holdingNo: string, basis: PrevYearBasis, reason: string): Promise<PrevYearBasisView> {
  const res = await fetch(`${API_BASE_URL}/admin/prev-year-basis/${encodeURIComponent(holdingNo.trim())}`, {
    method: "POST",
    headers: headers(true),
    body: JSON.stringify({ basis, reason }),
  });
  if (!res.ok) throw new Error(await failure(res, "Could not save"));
  return res.json();
}
