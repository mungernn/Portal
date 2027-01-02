import { getAdminToken } from "./admin-auth";

const API_BASE_URL = process.env.NEXT_PUBLIC_PROPERTY_TAX_API_URL || "http://localhost:4000/api/v1";

async function call<T>(path: string, init?: { method?: string; body?: unknown }): Promise<T> {
  const token = getAdminToken();
  const res = await fetch(`${API_BASE_URL}${path}`, {
    method: init?.method ?? "GET",
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
    cache: "no-store",
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Request failed.");
  return data as T;
}

// ---------- "Already registered" ----------

export interface AlreadyRegisteredReport {
  id: number;
  source: "mig_record" | "migrated_survey";
  migRecordId: number | null;
  surveyHoldingNo: string | null;
  ward: string | null;
  recordLabel: string;
  existingHoldingNo: string;
  remarks: string | null;
  reportedBy: string;
  reportedByRole: string;
  reportedAt: string;
  status: "pending" | "approved" | "rejected";
  decidedBy: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
  surveyed: {
    owner: string | null;
    relative: string | null;
    oldHoldingNo: string | null;
    oldPid: string | null;
    address: string | null;
  } | null;
  existing: {
    owner: string | null;
    relative: string | null;
    ward: string | null;
    address: string | null;
    oldHoldingNo: string | null;
    mobile: string | null;
    builtUpSqft: number | null;
  } | null;
}

export const fetchAlreadyRegistered = (status: "pending" | "decided" | "all") =>
  call<{ reports: AlreadyRegisteredReport[]; canDecide: boolean }>(`/admin/already-registered?status=${status}`);

export const fetchAlreadyRegisteredCount = () => call<{ pending: number }>("/admin/already-registered/count");

export const reportMigRecordAlreadyRegistered = (recordId: number, existingHoldingNo: string, remarks: string) =>
  call<{ id: number; existingHoldingNo: string }>(`/admin/already-registered/mig-record/${recordId}`, {
    method: "POST",
    body: { existingHoldingNo, remarks: remarks || null },
  });

export const reportSurveyAlreadyRegistered = (surveyHoldingNo: string, existingHoldingNo: string, remarks: string) =>
  call<{ id: number; existingHoldingNo: string }>(`/admin/already-registered/survey/${encodeURIComponent(surveyHoldingNo)}`, {
    method: "POST",
    body: { existingHoldingNo, remarks: remarks || null },
  });

export const decideAlreadyRegistered = (id: number, approve: boolean, note: string) =>
  call<{ status: string }>(`/admin/already-registered/${id}/decide`, { method: "POST", body: { approve, note: note || null } });

// ---------- Ward holdings list ----------

export interface WardHoldingRow {
  holdingNo: string;
  oldHoldingNo: string | null;
  ownerName: string | null;
  relative: string | null;
  address: string | null;
  mobile: string | null;
  builtUpSqft: number | null;
  usage: string | null;
  note: string | null;
}

export const fetchWardHoldingsWards = () =>
  call<{ wards: { ward: string; n: number }[]; allWards: boolean }>("/admin/ward-holdings-list/wards");

export const fetchWardHoldingsList = (ward: string) =>
  call<{ ward: string; holdings: WardHoldingRow[]; truncated: boolean }>(`/admin/ward-holdings-list?ward=${encodeURIComponent(ward)}`);

// ---------- Survey progress ----------

export interface SurveyProgressCounts {
  toEnter: number;
  notSubmitted: number;
  withTaxDaroga: number;
  withCityManager: number;
  withOther: number;
  sentBack: number;
  finalized: number;
}

export const fetchSurveyProgress = () =>
  call<{ wards: (SurveyProgressCounts & { ward: string })[]; totals: SurveyProgressCounts; oldestDays: Record<string, number | null> }>(
    "/admin/survey-progress",
  );

// ---------------------------------------------------------------- Survey status (Commissioner / DMC / CM / TD)

export type SurveyKind = "worklist" | "mig";
export type SurveyStage =
  "surveyor" | "sent_back" | "operator" | "tax_daroga" | "city_manager" | "deputy_commissioner" | "commissioner" | "other" | "done";
export interface SurveyStatusBlock {
  totals: Record<SurveyStage, number>;
  surveyors: { person: string; counts: Record<SurveyStage, number> }[];
}
export interface SurveyStatusItem {
  kind: SurveyKind;
  holding_no: string | null;
  mig_number: string | null;
  owner_name: string | null;
  ward: string | null;
  stage: SurveyStage;
  person: string | null;
  since: string | null;
}

export const fetchSurveyStatus = () =>
  call<{ worklist: SurveyStatusBlock; mig: SurveyStatusBlock; oldestSince: Record<string, string | null> }>("/admin/survey-status");
export const fetchSurveyStatusList = (kind: SurveyKind, stage: SurveyStage, person?: string) =>
  call<{ total: number; rows: SurveyStatusItem[] }>(
    `/admin/survey-status/list?kind=${kind}&stage=${stage}${person ? `&person=${encodeURIComponent(person)}` : ""}`,
  );
