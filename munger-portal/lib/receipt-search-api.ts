import { getAdminToken } from "./admin-auth";

const API_BASE_URL = process.env.NEXT_PUBLIC_PROPERTY_TAX_API_URL || "http://localhost:4000/api/v1";

function headers(): HeadersInit {
  const token = getAdminToken();
  return token ? { Authorization: `Bearer ${token}` } : {};
}

export type ReceiptKind = "property_tax" | "shop_rent" | "old_bill" | "historical";

export interface ReceiptSearchResult {
  kind: ReceiptKind;
  receiptNo: string;
  printedNo: string;
  exact: boolean;
  date: string | null;
  amount: string;
  holdingNo: string | null;
  shopNo: string | null;
  name: string | null;
  ward: string | null;
  paymentMode: string | null;
  collectedBy: string | null;
  status: string;
  statusNote: string | null;
  yearsPaid: string | null;
  /** A photo of the holding was taken with this collection (agency operator). */
  hasHoldingPhoto?: boolean;
  recordId: number | null;
  hasProof: boolean;
}

export async function searchReceipts(q: string): Promise<{ query: string; results: ReceiptSearchResult[]; truncated: boolean }> {
  const res = await fetch(`${API_BASE_URL}/admin/receipt-search?q=${encodeURIComponent(q)}`, { headers: headers() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Could not search receipts.");
  return data;
}

/** Opens the scanned bill / proof of an old bill or historical payment in a new tab. */
export async function openReceiptProof(r: ReceiptSearchResult): Promise<void> {
  const path =
    r.kind === "old_bill" ? `/admin/old-tax-receipts/${r.recordId}/proof` : `/admin/historical-payments/payment/${r.recordId}/proof`;
  const win = window.open("", "_blank");
  const res = await fetch(`${API_BASE_URL}${path}`, { headers: headers() });
  if (!res.ok) {
    win?.close();
    throw new Error("Could not open the scanned bill.");
  }
  const url = URL.createObjectURL(await res.blob());
  if (win) win.location.href = url;
  else window.open(url, "_blank");
}

/** The photo of the holding taken with an agency operator's collection, in a new tab. */
export async function openHoldingPhoto(receiptNo: string): Promise<void> {
  const win = window.open("", "_blank");
  const res = await fetch(`${API_BASE_URL}/admin/payment-photos/${encodeURIComponent(receiptNo)}`, { headers: headers() });
  if (!res.ok) {
    win?.close();
    throw new Error("Could not open the photo of the holding.");
  }
  const url = URL.createObjectURL(await res.blob());
  if (win) win.location.href = url;
  else window.open(url, "_blank");
}
