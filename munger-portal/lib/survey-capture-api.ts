import { getAdminToken } from "./admin-auth";
import { getOperatorToken } from "./auth";

const API_BASE_URL = process.env.NEXT_PUBLIC_PROPERTY_TAX_API_URL || "http://localhost:4000/api/v1";

async function call<T>(token: string | null, path: string, init: RequestInit = {}, fallback = "Request failed"): Promise<T> {
  if (!token) throw new Error("Not logged in - please log in again.");
  const res = await fetch(`${API_BASE_URL}${path}`, {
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

// ---------------------------------------------------------------- surveyor (admin login)

export interface CaptureInput {
  holdingNo?: string | null;
  migRecordId?: number | null;
  gpsLat: number;
  gpsLng: number;
  gpsAccuracy?: number | null;
  photoBase64Data: string;
  photoMimeType: string;
  remarks?: string | null;
}

/** Tax Surveyor / MIG Surveyor: the GPS location and photo of a surveyed holding, to the counter operator for entry. */
export const forwardSurveyToOperator = (input: CaptureInput) =>
  call<{ id: number; holdingNo: string }>(
    getAdminToken(),
    "/admin/survey-captures",
    { method: "POST", body: JSON.stringify(input) },
    "Could not forward it.",
  );

/** The surveyor's red buttons: old MIG holdings of his wards still to survey. */
export const fetchSurveyorCounts = () =>
  call<{ oldMigToSurvey: number }>(getAdminToken(), "/admin/survey-captures/surveyor-counts", {}, "Could not load the counts.");

// ---------------------------------------------------------------- counter operator

export type OperatorSurveyTab = "to_enter" | "sent_back" | "entered";

export interface SurveyCapture {
  id: number;
  holding_no: string;
  kind: "worklist" | "mig";
  gps_lat: number;
  gps_lng: number;
  gps_accuracy_m: number | null;
  remarks: string | null;
  captured_by_name: string;
  captured_by_role: string;
  captured_at: string;
  status: "with_operator" | "entered";
  request_id: number | null;
  entered_by_name: string | null;
  entered_at: string | null;
  owner_name: string;
  ward: string | null;
  address: string | null;
  old_holding_no: string | null;
  request_status: "pending" | "approved" | "rejected" | "reverted" | null;
  current_stage: string | null;
  revert_comment: string | null;
  reverted_by: string | null;
  proposed_data?: Record<string, unknown> | null;
  discrepancy_notes?: string | null;
}

export const fetchOperatorSurveys = (tab: OperatorSurveyTab) =>
  call<{ captures: SurveyCapture[]; counts: { toEnter: number; sentBack: number } }>(
    getOperatorToken(),
    `/operator/survey-captures?tab=${tab}`,
    {},
    "Could not load the surveys.",
  );
export const fetchOperatorSurveyCounts = () =>
  call<{ toEnter: number; sentBack: number }>(getOperatorToken(), "/operator/survey-captures/counts", {}, "Could not load.");
export const fetchOperatorSurvey = (id: number) =>
  call<SurveyCapture>(getOperatorToken(), `/operator/survey-captures/${id}`, {}, "Survey not found.");

/** The surveyor's photo as an object URL (the request needs the operator's token). */
export async function operatorSurveyPhotoUrl(id: number): Promise<string> {
  const token = getOperatorToken();
  if (!token) throw new Error("Not logged in.");
  const res = await fetch(`${API_BASE_URL}/operator/survey-captures/${id}/photo`, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) throw new Error("Could not load the photo.");
  return URL.createObjectURL(await res.blob());
}

export interface SurveyEntryInput {
  notes: string;
  proposedData: Record<string, unknown>;
  surveyFormPdfBase64Data?: string | null;
  surveyFormPdfMimeType?: string | null;
}
export const enterOperatorSurvey = (id: number, input: SurveyEntryInput) =>
  call<{ requestId: number; holdingNo: string }>(
    getOperatorToken(),
    `/operator/survey-captures/${id}/enter`,
    { method: "POST", body: JSON.stringify(input) },
    "Could not send the survey.",
  );
export const resubmitOperatorSurvey = (id: number, input: SurveyEntryInput) =>
  call<{ requestId: number }>(
    getOperatorToken(),
    `/operator/survey-captures/${id}/resubmit`,
    { method: "POST", body: JSON.stringify(input) },
    "Could not resend it.",
  );

// ---------------------------------------------------------------- holding notes (counter operator / agency operator / officials)

export interface HoldingNote {
  id: number;
  holding_no: string;
  comments: string;
  has_pdf: boolean;
  pdf_name: string | null;
  receipt_no: string | null;
  added_by_name: string;
  added_by_role: "operator" | "agency_operator";
  added_at: string;
}

/** Whose session: the counter operator's or an admin (agency operator, officials). */
export type NotesAs = "operator" | "admin";
const tokenFor = (as: NotesAs) => (as === "operator" ? getOperatorToken() : getAdminToken());

export const fetchHoldingNotes = (as: NotesAs, holdingNo: string) =>
  call<{ notes: HoldingNote[] }>(tokenFor(as), `/properties/${encodeURIComponent(holdingNo)}/notes`, {}, "Could not load the notes.");
export const addHoldingNote = (
  as: NotesAs,
  holdingNo: string,
  input: { comments: string; pdfBase64Data?: string | null; pdfName?: string | null; receiptNo?: string | null },
) =>
  call<HoldingNote>(
    tokenFor(as),
    `/properties/${encodeURIComponent(holdingNo)}/notes`,
    { method: "POST", body: JSON.stringify(input) },
    "Could not save the note.",
  );

export async function openHoldingNotePdf(as: NotesAs, holdingNo: string, id: number): Promise<void> {
  const token = tokenFor(as);
  if (!token) throw new Error("Not logged in.");
  const win = window.open("", "_blank");
  const res = await fetch(`${API_BASE_URL}/properties/${encodeURIComponent(holdingNo)}/notes/${id}/pdf`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    win?.close();
    throw new Error("Could not open the PDF.");
  }
  const url = URL.createObjectURL(await res.blob());
  if (win) win.location.href = url;
  else window.open(url, "_blank");
}
