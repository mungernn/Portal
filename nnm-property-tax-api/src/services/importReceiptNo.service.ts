import type { Pool } from "pg";
import { pool } from "../config/db";

/**
 * Receipt numbers of uploaded (old) data that are already used in the live data (Dec 2026). The old systems reused
 * numbers, so an uploaded receipt can carry the number of a live receipt of another holding, or of a different receipt
 * of the same holding. Such an uploaded receipt is imported as "MG" + its number (MG40747; then MG40747-2, -3 ... if
 * that is taken too), so its payment is not lost. A live receipt with the same number, holding, amount and date is the
 * same receipt (already imported) - it is not added again.
 */

const MAX_TRIES = 20;

export interface ImportedReceiptNo {
  /** The number to store, or null when this very receipt is already in the live data. */
  receiptNo: string | null;
  /** Set when the uploaded number was already used: why it was renamed. */
  renamedBecause: string | null;
}

const istDate = (v: string | Date | null | undefined): string | null => {
  if (!v) return null;
  const d = v instanceof Date ? v : new Date(v);
  if (Number.isNaN(d.getTime())) return null;
  return new Date(d.getTime() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
};

export async function importedReceiptNo(
  uploadedNo: string,
  holdingNo: string,
  amount: number | null,
  date: string | Date | null,
  db: Pick<Pool, "query"> = pool,
): Promise<ImportedReceiptNo> {
  const no = uploadedNo.trim();
  const upDate = istDate(date);
  let because: string | null = null;
  for (let i = 0; i < MAX_TRIES; i++) {
    const candidate = i === 0 ? no : i === 1 ? `MG${no}` : `MG${no}-${i}`;
    const { rows } = await db.query<{ holding_no: string; amount: number; d: string }>(
      `SELECT holding_no, amount_received::float8 AS amount, to_char(txn_date AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') AS d
         FROM transactions WHERE receipt_no = $1`,
      [candidate],
    );
    const live = rows[0];
    if (!live) return { receiptNo: candidate, renamedBecause: i === 0 ? null : because };
    const sameReceipt =
      live.holding_no.replace(/ /g, "") === holdingNo.replace(/ /g, "") &&
      amount !== null &&
      Math.abs(Number(live.amount) - amount) < 0.01 &&
      (!upDate || live.d === upDate);
    if (sameReceipt) return { receiptNo: null, renamedBecause: null };
    if (i === 0) {
      because =
        live.holding_no.replace(/ /g, "") === holdingNo.replace(/ /g, "")
          ? `receipt no. ${no} is already used by a different receipt of this holding (₹${live.amount} on ${live.d})`
          : `receipt no. ${no} is already used by holding ${live.holding_no}`;
    }
  }
  throw new Error(`Receipt ${no}: no free number found (tried ${no}, MG${no}, MG${no}-2 ... -${MAX_TRIES - 1}).`);
}
