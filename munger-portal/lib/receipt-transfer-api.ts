import { getAdminToken } from "./admin-auth";

const API_BASE_URL = process.env.NEXT_PUBLIC_PROPERTY_TAX_API_URL || "http://localhost:4000/api/v1";

async function call<T>(path: string, init: RequestInit = {}, fallback = "Request failed"): Promise<T> {
  const token = getAdminToken();
  if (!token) throw new Error("Not logged in - please log in again.");
  const res = await fetch(`${API_BASE_URL}/admin/receipt-transfers${path}`, {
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

export interface TransferPreview {
  receipt: { receiptNo: string; date: string; paymentMode: string; amount: number; instrumentNo: string | null; demandNo: string | null };
  from: {
    holdingNo: string;
    ownerName: string;
    ward: string | null;
    areaSqft: string | null;
    taxPaidTillYear: string | null;
    paidTillAfter: string | null;
  };
  to: {
    holdingNo: string;
    ownerName: string;
    ward: string | null;
    areaSqft: string | null;
    taxPaidTillYear: string | null;
    /** null: a notice backdated to backdateMonth, made when the Commissioner approves. */
    noticeNo: string | null;
    noticeAmount: number;
    paidTillAfter: string | null;
    backdateMonth: string | null;
    backdateLabel: string | null;
    breakdown: {
      currentYearTax: number;
      rebate: number;
      lateFee: number;
      arrears: number;
      arrearsPenalty: number;
      otherCharges: number;
    } | null;
  };
}

export interface ReceiptTransfer {
  id: number;
  receipt_no: string;
  from_holding_no: string;
  from_demand_no: string | null;
  to_holding_no: string;
  to_demand_no: string | null;
  backdate_month: string | null;
  amount: number;
  reason: string;
  status: "pending" | "approved" | "rejected";
  entered_by_name: string;
  entered_at: string;
  decided_by_name: string | null;
  decided_at: string | null;
  decision_remarks: string | null;
  from_paid_till_before: string | null;
  from_paid_till_after: string | null;
  txn_date: string | null;
  payment_mode: string | null;
  instrument_no: string | null;
  from_owner: string | null;
  from_ward: string | null;
  from_area: string | null;
  to_owner: string | null;
  to_ward: string | null;
  to_area: string | null;
}

type Ids = { receiptNo: string; toHoldingNo: string; toDemandNo?: string | null; backdateMonth?: string | null };

export const previewTransfer = (b: Ids) =>
  call<TransferPreview>("/preview", { method: "POST", body: JSON.stringify(b) }, "Could not check the transfer.");
export const submitTransfer = (b: Ids & { reason: string }) =>
  call<{ id: number }>("", { method: "POST", body: JSON.stringify(b) }, "Could not send the transfer.");
export const fetchTransfers = (status?: string) =>
  call<{ transfers: ReceiptTransfer[]; pending: number }>(status ? `?status=${status}` : "", {}, "Could not load the transfers.");
export const approveTransfer = (id: number, remarks: string) =>
  call<{ approved: boolean; fromHoldingNo: string; fromPaidTill: string | null; toHoldingNo: string; toPaidTill: string }>(
    `/${id}/approve`,
    { method: "POST", body: JSON.stringify({ remarks }) },
    "Could not approve.",
  );
export const rejectTransfer = (id: number, reason: string) =>
  call<{ rejected: boolean }>(`/${id}/reject`, { method: "POST", body: JSON.stringify({ reason }) }, "Could not reject.");
