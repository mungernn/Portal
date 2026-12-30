import { pool } from "../config/db";
import type { AdminRole } from "../types/admin.types";

/**
 * Receipt search (Dec 2026): find any receipt by its number, old or new - property tax receipts (including the initial
 * upload and cancelled / failed ones), shop rent receipts, old tax bills entered by the Tax Daroga, and old payments
 * recorded in a historical settlement (by their bill / reference number).
 *
 * The printed number may be typed in full ("40747/Payment/04/12/2026", "12/ShopRentReceipt/...") - only the number
 * before the first "/<type>/" part is searched. Exact matches come first; with 3 or more characters, receipts whose
 * number contains the text are listed too.
 */

export type ReceiptKind = "property_tax" | "shop_rent" | "old_bill" | "historical";

export interface ReceiptSearchResult {
  kind: ReceiptKind;
  /** Number as stored. */
  receiptNo: string;
  /** Number as printed on the receipt. */
  printedNo: string;
  exact: boolean;
  date: string | null; // YYYY-MM-DD (IST)
  amount: string;
  holdingNo: string | null;
  shopNo: string | null;
  name: string | null;
  ward: string | null;
  paymentMode: string | null;
  collectedBy: string | null;
  /** paid | cancelled | pending | failed | bounced | recorded */
  status: string;
  statusNote: string | null;
  yearsPaid: string | null;
  /** A photo of the holding was taken with this collection (agency operator, migration 233). */
  hasHoldingPhoto?: boolean;
  /** Old bill / historical payment id, for opening the scanned proof. */
  recordId: number | null;
  hasProof: boolean;
}

const SHOP_ONLY: AdminRole[] = ["stall_prabhari"];
const PROOF_ROLES: AdminRole[] = ["tax_daroga", "city_manager", "deputy_commissioner", "commissioner"];

const MAX_RESULTS = 50;

/** "40747/Payment/04/12/2026" -> "40747"; anything else is searched as typed. */
export function normaliseReceiptQuery(raw: string): string {
  const q = raw.trim();
  const m = q.match(/^(.+?)\/(payment|shoprentreceipt|receipt)\//i);
  return (m ? m[1]! : q).trim();
}

function dmyPrinted(no: string, type: string, date: string | null): string {
  if (!date) return no;
  const [y, m, d] = date.split("-");
  return `${no}/${type}/${d}/${m}/${y}`;
}

export async function searchReceipts(
  rawQuery: string,
  role: AdminRole,
): Promise<{ query: string; results: ReceiptSearchResult[]; truncated: boolean }> {
  const q = normaliseReceiptQuery(rawQuery);
  if (!q) return { query: q, results: [], truncated: false };
  const partial = q.length >= 3;
  const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const shopOnly = SHOP_ONLY.includes(role);
  const canProof = PROOF_ROLES.includes(role);
  const lim = MAX_RESULTS + 1;
  const ist = (col: string) => `to_char((${col}) AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD')`;

  const tasks: Promise<ReceiptSearchResult[]>[] = [];

  if (!shopOnly) {
    tasks.push(
      pool
        .query<{
          receipt_no: string;
          exact: boolean;
          d: string;
          amount: string;
          holding_no: string;
          owner_name: string | null;
          ward: string | null;
          payment_mode: string;
          collected_by: string;
          status: string;
          cancelled: boolean;
          cancelled_reason: string | null;
          reconcile_status: string;
          periods: string | null;
          legacy: string | null;
          has_photo: boolean;
        }>(
          `SELECT t.receipt_no, upper(t.receipt_no) = upper($1) AS exact, ${ist("t.txn_date")} AS d, t.amount_received::text AS amount,
                  t.holding_no, p.owner_name, p.ward::text AS ward, t.payment_mode, COALESCE(t.tax_collector_name, t.collected_by) AS collected_by,
                  t.status, t.cancelled, t.cancelled_reason, t.reconcile_status,
                  (SELECT string_agg(e->>'period', ', ') FROM jsonb_array_elements(CASE WHEN jsonb_typeof(t.arrear_stages_paid) = 'array' THEN t.arrear_stages_paid ELSE '[]'::jsonb END) e) AS periods,
                  t.arrear_periods_paid AS legacy,
                  EXISTS (SELECT 1 FROM payment_holding_photos ph WHERE ph.receipt_no = t.receipt_no) AS has_photo
             FROM transactions t LEFT JOIN properties p ON p.holding_no = t.holding_no
            WHERE t.receipt_no IS NOT NULL AND (upper(t.receipt_no) = upper($1) OR ($2 AND t.receipt_no ILIKE $3))
            ORDER BY (upper(t.receipt_no) = upper($1)) DESC, t.txn_date DESC LIMIT ${lim}`,
          [q, partial, like],
        )
        .then(({ rows }) =>
          rows.map((r) => {
            let status = "paid";
            let note: string | null = null;
            if (r.cancelled) {
              status = "cancelled";
              note = r.cancelled_reason;
            } else if (r.reconcile_status === "bounced") {
              status = "bounced";
              note = "Cheque / DD bounced";
            } else if (r.status !== "success") {
              status = r.status === "pending" ? "pending" : "failed";
              note = r.status === "pending" ? "Online payment not confirmed" : `Payment ${r.status}`;
            } else if (r.reconcile_status === "pending" || r.reconcile_status === "pm_verified") {
              note = r.reconcile_status === "pm_verified" ? "Not yet reconciled - with the City Manager" : "Not yet reconciled";
            }
            return {
              kind: "property_tax" as const,
              receiptNo: r.receipt_no,
              printedNo: dmyPrinted(r.receipt_no, "Payment", r.d),
              exact: r.exact,
              date: r.d,
              amount: r.amount,
              holdingNo: r.holding_no,
              shopNo: null,
              name: r.owner_name,
              ward: r.ward,
              paymentMode: r.payment_mode,
              collectedBy: r.collected_by,
              status,
              statusNote: note,
              yearsPaid: r.periods || r.legacy || null,
              hasHoldingPhoto: r.has_photo,
              recordId: null,
              hasProof: false,
            };
          }),
        ),
    );

    tasks.push(
      pool
        .query<{
          id: string;
          bill_no: string;
          exact: boolean;
          d: string;
          total_paid: string;
          holding_no: string;
          owner_name: string | null;
          ward: string | null;
          year_from: number;
          year_to: number;
          entered_by_name: string;
        }>(
          `SELECT b.id, b.bill_no, upper(btrim(b.bill_no)) = upper($1) AS exact, to_char(b.bill_date, 'YYYY-MM-DD') AS d, b.total_paid::text AS total_paid,
                  b.holding_no, p.owner_name, p.ward::text AS ward, b.year_from, b.year_to, b.entered_by_name
             FROM old_tax_receipts b LEFT JOIN properties p ON p.holding_no = b.holding_no
            WHERE upper(btrim(b.bill_no)) = upper($1) OR ($2 AND b.bill_no ILIKE $3)
            ORDER BY (upper(btrim(b.bill_no)) = upper($1)) DESC, b.bill_date DESC LIMIT ${lim}`,
          [q, partial, like],
        )
        .then(({ rows }) =>
          rows.map((r) => ({
            kind: "old_bill" as const,
            receiptNo: r.bill_no,
            printedNo: r.bill_no,
            exact: r.exact,
            date: r.d,
            amount: r.total_paid,
            holdingNo: r.holding_no,
            shopNo: null,
            name: r.owner_name,
            ward: r.ward,
            paymentMode: null,
            collectedBy: null,
            status: "recorded",
            statusNote: `Old bill entered by ${r.entered_by_name}`,
            yearsPaid:
              r.year_from === r.year_to
                ? `${r.year_from}-${r.year_from + 1}`
                : `${r.year_from}-${r.year_from + 1} to ${r.year_to}-${r.year_to + 1}`,
            recordId: Number(r.id),
            hasProof: canProof,
          })),
        ),
    );

    tasks.push(
      pool
        .query<{
          id: string;
          reference: string;
          exact: boolean;
          d: string;
          amount: string;
          holding_no: string;
          owner_name: string | null;
          ward: string | null;
          remarks: string | null;
          has_proof: boolean;
          settlement_status: string | null;
        }>(
          `SELECT h.id, h.reference, upper(btrim(h.reference)) = upper($1) AS exact, to_char(h.paid_on, 'YYYY-MM-DD') AS d, h.amount::text AS amount,
                  h.holding_no, p.owner_name, p.ward::text AS ward, h.remarks, h.proof_path IS NOT NULL AS has_proof, s.status AS settlement_status
             FROM historical_payments h LEFT JOIN properties p ON p.holding_no = h.holding_no
             LEFT JOIN historical_payment_settlements s ON s.id = h.settlement_id
            WHERE upper(btrim(h.reference)) = upper($1) OR ($2 AND h.reference ILIKE $3)
            ORDER BY (upper(btrim(h.reference)) = upper($1)) DESC, h.paid_on DESC LIMIT ${lim}`,
          [q, partial, like],
        )
        .then(({ rows }) =>
          rows.map((r) => ({
            kind: "historical" as const,
            receiptNo: r.reference,
            printedNo: r.reference,
            exact: r.exact,
            date: r.d,
            amount: r.amount,
            holdingNo: r.holding_no,
            shopNo: null,
            name: r.owner_name,
            ward: r.ward,
            paymentMode: null,
            collectedBy: null,
            status: "recorded",
            statusNote: `Old payment in a historical settlement${r.settlement_status ? ` (${r.settlement_status.replace(/_/g, " ")})` : ""}${r.remarks ? ` - ${r.remarks}` : ""}`,
            yearsPaid: null,
            recordId: Number(r.id),
            hasProof: canProof && r.has_proof,
          })),
        ),
    );
  }

  tasks.push(
    pool
      .query<{
        receipt_no: string;
        exact: boolean;
        d: string;
        amount: string;
        shop_no: string;
        holder: string | null;
        market_name: string | null;
        payment_mode: string;
        collected_by: string;
      }>(
        `SELECT r.receipt_no, upper(r.receipt_no) = upper($1) AS exact, ${ist("r.txn_date")} AS d, r.amount_received::text AS amount, r.shop_no,
                COALESCE(a.holder_name, a.agreement_holder_name, a.present_occupant_name) AS holder, s.market_name, r.payment_mode, r.collected_by
           FROM shop_rent_payments r LEFT JOIN shops s ON s.shop_no = r.shop_no LEFT JOIN shop_agreements a ON a.id = r.agreement_id
          WHERE upper(r.receipt_no) = upper($1) OR ($2 AND r.receipt_no ILIKE $3)
          ORDER BY (upper(r.receipt_no) = upper($1)) DESC, r.txn_date DESC LIMIT ${lim}`,
        [q, partial, like],
      )
      .then(({ rows }) =>
        rows.map((r) => ({
          kind: "shop_rent" as const,
          receiptNo: r.receipt_no,
          printedNo: dmyPrinted(r.receipt_no, "ShopRentReceipt", r.d),
          exact: r.exact,
          date: r.d,
          amount: r.amount,
          holdingNo: null,
          shopNo: r.shop_no,
          name: r.holder,
          ward: r.market_name,
          paymentMode: r.payment_mode,
          collectedBy: r.collected_by,
          status: "paid",
          statusNote: null,
          yearsPaid: null,
          recordId: null,
          hasProof: false,
        })),
      ),
  );

  const all = (await Promise.all(tasks)).flat();
  all.sort((a, b) => Number(b.exact) - Number(a.exact) || (b.date ?? "").localeCompare(a.date ?? ""));
  return { query: q, results: all.slice(0, MAX_RESULTS), truncated: all.length > MAX_RESULTS };
}
