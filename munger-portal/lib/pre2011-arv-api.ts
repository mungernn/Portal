import { getAdminToken } from "./admin-auth";

/** Pre-2011 ARV from the old demand register: Tax Daroga enters, City Manager approves (migration 146). */

const API_BASE_URL = process.env.NEXT_PUBLIC_PROPERTY_TAX_API_URL || "http://localhost:4000/api/v1";

async function call<T>(path: string, init: RequestInit = {}, fallback = "Something went wrong."): Promise<T> {
  const token = getAdminToken();
  if (!token) throw new Error("Not logged in - please log in again.");
  const res = await fetch(`${API_BASE_URL}/admin/pre2011-arv${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...(init.headers ?? {}) },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || fallback);
  return body as T;
}

export interface WorklistRow {
  holdingNo: string;
  ownerName: string;
  ward: string | null;
  taxPaidTillYear: string | null;
  missingYears: string;
  awaitingApprovalSince: string | null;
}

export interface NeededPeriod {
  period: string;
  taxRatePercent: number;
  pendingYears: string;
  pendingYearCount: number;
  /** Each pending year (start year). */
  pendingYearList: number[];
  /** The years of the period the holding existed in - the range a part can take. */
  spanFrom: number;
  spanTo: number;
}

/** One line of an entry: an ARV for a whole period, or for a part of it (fromYear / toYear). */
export interface ArvLine {
  period: string;
  arv: number;
  fromYear?: number | null;
  toYear?: number | null;
}

export interface EntryLine {
  period: string;
  fromYear?: number | null;
  toYear?: number | null;
  arv: number;
  taxRatePercent: number;
  annualTax: number;
  pendingYears: number;
  pendingTax: number;
}

export interface Pre2011Entry {
  id: string;
  holding_no: string;
  owner_name: string;
  ward: string | null;
  tax_paid_till_year: string | null;
  entries: ArvLine[];
  lines: EntryLine[];
  pendingTaxTotal: number;
  register_reference: string;
  remarks: string | null;
  status: "pending" | "approved" | "rejected" | "reverted";
  entered_by_name: string;
  entered_at: string;
  decided_by_name: string | null;
  decided_at: string | null;
  decision_remarks: string | null;
  reverted_from?: "pending" | "approved" | null;
  reverted_by_name?: string | null;
  reverted_by_role?: string | null;
  reverted_at?: string | null;
  revert_comment?: string | null;
}

export interface HoldingLookup {
  holding: {
    holdingNo: string;
    ownerName: string;
    ward: string | null;
    address: string | null;
    oldHoldingNo: string | null;
    holdingCreationYear: string | null;
    taxPaidTillYear: string | null;
  };
  missingYears: string | null;
  missingAfter2011: string | null;
  neededPeriods: NeededPeriod[];
  pending: { id: string; entered_at: string; entered_by_name: string } | null;
  history: ({
    id: string;
    entries: ArvLine[];
    register_reference: string;
    remarks: string | null;
    status: string;
    entered_by_name: string;
    entered_at: string;
    decided_by_name: string | null;
    decision_remarks: string | null;
  } & Pick<Pre2011Entry, "reverted_from" | "reverted_by_name" | "reverted_by_role" | "reverted_at" | "revert_comment">)[];
}

export const fetchWorklist = (ward?: string) =>
  call<{ holdings: WorklistRow[] }>(`/worklist${ward ? `?ward=${encodeURIComponent(ward)}` : ""}`, {}, "Could not load the worklist.").then((r) => r.holdings);
export const lookupHolding = (holdingNo: string) => call<HoldingLookup>(`/holding/${encodeURIComponent(holdingNo.trim())}`, {}, "Could not load this holding.");
export const fetchEntries = (status?: string) =>
  call<{ entries: Pre2011Entry[]; pending: number; role: string }>(`/entries${status ? `?status=${status}` : ""}`, {}, "Could not load the entries.");
export const fetchPendingCount = () => call<{ pending: number }>("/pending-count").then((r) => r.pending);
export const submitEntry = (body: { holdingNo: string; entries: ArvLine[]; registerReference: string; remarks: string | null }) =>
  call<{ id: number }>("/entries", { method: "POST", body: JSON.stringify(body) }, "Could not save the entry.");
export const approveEntry = (id: string, remarks: string | null) => call(`/entries/${id}/approve`, { method: "POST", body: JSON.stringify({ remarks }) }, "Could not approve.");
/** Back to the Tax Daroga for correction: waiting entry (City Manager / DMC / MC) or approved entry (DMC / MC). */
export const revertEntry = (id: string, comment: string) =>
  call<{ reverted: boolean; from: string }>(`/entries/${id}/revert`, { method: "POST", body: JSON.stringify({ comment }) }, "Could not revert.");
export const ROLE_NAME: Record<string, string> = { city_manager: "City Manager", deputy_commissioner: "DMC", commissioner: "Municipal Commissioner" };
export const rejectEntry = (id: string, reason: string) => call(`/entries/${id}/reject`, { method: "POST", body: JSON.stringify({ reason }) }, "Could not reject.");

// ---- Pre-2011 ARV correction (migration 226): Tax Daroga enters with office order + demand register proofs; Commissioner approves ----
export interface CorrectionSegment {
  fromYear: number;
  toYear: number;
  arv: number | null;
  annualTax: number | null;
}
export interface CorrectionPeriod {
  period: string;
  /** On record now, in parts where the ARV changed within the period. */
  segments: CorrectionSegment[];
  pendingYearList: number[];
  ratePercent: number;
  startYear: number;
  closingYear: number;
  years: number;
  currentArv: number | null;
  currentAnnualTax: number | null;
  pendingYears: number;
}
export interface CorrectionLine {
  period: string;
  /** The years corrected, e.g. "2003-2004 to 2007-2008" (absent on corrections of a whole period made before parts). */
  label?: string;
  fromYear?: number;
  toYear?: number;
  /** The ARV on record differed across these years. */
  oldArvVaries?: boolean;
  oldArv: number | null;
  oldAnnualTax: number | null;
  newArv: number;
  newRatePercent: number;
  newAnnualTax: number;
  startYear: number;
  closingYear: number;
  years: number;
  oldTotal: number | null;
  newTotal: number;
  pendingYears: number;
  pendingChange: number;
}
export interface Correction {
  id: number;
  holding_no: string;
  owner_name: string;
  ward: string | null;
  lines: CorrectionLine[];
  basis: string;
  office_order_no: string;
  office_order_date: string;
  status: "pending" | "approved" | "rejected";
  entered_by_name: string;
  entered_at: string;
  decided_by_name: string | null;
  decided_at: string | null;
  decision_remarks: string | null;
  proofs: { id: number; kind: "office_order" | "demand_register"; fileName: string; mimeType: string; size: number }[] | null;
}
export interface CorrectionLookup {
  holding: {
    holdingNo: string;
    ownerName: string;
    ward: string | null;
    address: string | null;
    oldHoldingNo: string | null;
    holdingCreationYear: string | null;
    taxPaidTillYear: string | null;
  };
  periods: CorrectionPeriod[];
  pending: Correction | null;
  history: Correction[];
}
export interface ProofUpload {
  base64: string;
  mimeType: string;
  fileName: string;
}

export const fetchCorrectionHolding = (holdingNo: string) =>
  call<CorrectionLookup>(`/corrections/holding/${encodeURIComponent(holdingNo.trim())}`, {}, "Could not find the holding.");
export const fetchCorrections = (status?: string) =>
  call<{ corrections: Correction[]; pending: number }>(`/corrections${status ? `?status=${status}` : ""}`, {}, "Could not load the corrections.");
export const submitCorrection = (body: {
  holdingNo: string;
  lines: { period: string; newArv: number; fromYear: number; toYear: number }[];
  basis: string;
  officeOrderNo: string;
  officeOrderDate: string;
  officeOrder: ProofUpload;
  demandRegister: ProofUpload;
}) => call<{ id: number }>("/corrections", { method: "POST", body: JSON.stringify(body) }, "Could not submit the correction.");
export const approveCorrection = (id: number, remarks: string) =>
  call<{ approved: boolean; noticesClosed: number }>(`/corrections/${id}/approve`, { method: "POST", body: JSON.stringify({ remarks }) }, "Could not approve.");
export const rejectCorrection = (id: number, reason: string) =>
  call<{ rejected: boolean }>(`/corrections/${id}/reject`, { method: "POST", body: JSON.stringify({ reason }) }, "Could not reject.");

/** Opens a proof (PDF / photo) in a new tab - it needs the login token, so it is fetched first. */
export async function openCorrectionProof(id: number): Promise<void> {
  const token = getAdminToken();
  if (!token) throw new Error("Not logged in - please log in again.");
  const win = window.open("", "_blank");
  const res = await fetch(`${API_BASE_URL}/admin/pre2011-arv/corrections/proofs/${id}`, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) {
    win?.close();
    throw new Error("Could not open the proof.");
  }
  const url = URL.createObjectURL(await res.blob());
  if (win) win.location.href = url;
  else window.location.href = url;
}
