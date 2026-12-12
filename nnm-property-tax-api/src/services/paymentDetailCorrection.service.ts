import { pool } from "../config/db";
import { ApiError } from "../utils/ApiError";
import type { TransactionRow } from "../repositories/payment.repository";
import { reconciliationRule, validatePaymentDetails, type PaymentDetails } from "./paymentDetails.service";

/**
 * Payment detail corrections (Dec 2026, migration 220). During reconciliation the Project Manager finds a detail entered
 * wrongly at collection - a UTR number, a cheque / DD number or date, the bank, the card holder... - and corrects it here.
 * The amount is never changed. The mode can change only within the same kind of reconciliation (card / UPI / online
 * banking among themselves, cheque / DD among themselves), so the demand-on-hold rules stay the same. The receipt, the
 * reconciliation list and the transaction ledger all carry the corrected details; every correction is logged with the
 * old and new values and the reason.
 */

export const CORRECTABLE_MODES = ["Card", "UPI", "Online Banking", "Cheque", "Demand Draft"] as const;

/** Older stored names counted as today's mode, for checking the details. */
function canonicalMode(mode: string): string {
  const m = mode.trim().toLowerCase();
  if (m === "dd") return "Demand Draft";
  if (m === "online / upi") return "UPI";
  return CORRECTABLE_MODES.find((x) => x.toLowerCase() === m) ?? mode.trim();
}

export interface PaymentDetailCorrectionInput {
  paymentMode: string;
  instrumentNo?: string | null;
  instrumentDate?: string | null;
  bankName?: string | null;
  branchName?: string | null;
  cardType?: string | null;
  cardHolderName?: string | null;
  cardLast4?: string | null;
  reason: string;
}

const FIELD_LABEL: Record<string, string> = {
  paymentMode: "Payment mode",
  instrumentNo: "UTR / cheque / DD / transaction no.",
  instrumentDate: "Date",
  bankName: "Bank",
  branchName: "Branch",
  cardType: "Card type",
  cardHolderName: "Card holder",
  cardLast4: "Card last 4 digits",
};

const ymd = (d: unknown): string | null => {
  if (!d) return null;
  if (d instanceof Date) {
    const ist = new Date(d.getTime() + 5.5 * 3600 * 1000);
    return ist.toISOString().slice(0, 10);
  }
  return String(d).slice(0, 10);
};

export async function correctPaymentDetails(
  receiptNo: string,
  input: PaymentDetailCorrectionInput,
  by: { id: number; name: string },
): Promise<{ receiptNo: string; changes: Record<string, { from: string | null; to: string | null }> }> {
  const reason = input.reason.trim();
  if (reason.length < 3) throw ApiError.badRequest("Give the reason for the correction (e.g. UTR as per bank statement).");

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const { rows } = await client.query<TransactionRow & { instrument_date_text: string | null }>(
      `SELECT *, to_char(instrument_date, 'YYYY-MM-DD') AS instrument_date_text FROM transactions WHERE receipt_no = $1 FOR UPDATE`,
      [receiptNo],
    );
    const txn = rows[0];
    if (!txn) throw ApiError.notFound(`Receipt ${receiptNo} not found.`);
    if (txn.cancelled || txn.reconcile_status === "bounced" || txn.reconcile_status === "cancelled") {
      throw ApiError.badRequest(`Receipt ${receiptNo} is cancelled / bounced - its details can no longer be corrected.`);
    }
    if (txn.reconcile_status === "not_required") throw ApiError.badRequest(`Receipt ${receiptNo} does not go through reconciliation.`);

    const oldMode = canonicalMode(txn.payment_mode);
    const oldRule = reconciliationRule(oldMode);
    if (oldRule !== "pending" && oldRule !== "hold") {
      throw ApiError.badRequest(
        `Receipt ${receiptNo} was paid by ${txn.payment_mode} - only card, UPI, online banking, cheque and DD details can be corrected here.`,
      );
    }
    const newMode = canonicalMode(input.paymentMode);
    if (!(CORRECTABLE_MODES as readonly string[]).includes(newMode))
      throw ApiError.badRequest(`"${input.paymentMode}" cannot be chosen here.`);
    if (reconciliationRule(newMode) !== reconciliationRule(oldMode)) {
      throw ApiError.badRequest(
        reconciliationRule(oldMode) === "hold"
          ? "A cheque / DD payment can only be corrected to Cheque or Demand Draft."
          : "A card / UPI / online banking payment can only be corrected to Card, UPI or Online Banking.",
      );
    }
    if (input.instrumentDate) {
      const d = input.instrumentDate.slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) throw ApiError.badRequest("Enter the date as YYYY-MM-DD.");
      const todayIst = new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
      if (d > todayIst) throw ApiError.badRequest("The date cannot be in the future.");
    }

    const next: PaymentDetails = validatePaymentDetails({ ...input, paymentMode: newMode });
    const storedMode = newMode === oldMode ? txn.payment_mode : newMode;

    const before: Record<string, string | null> = {
      paymentMode: txn.payment_mode,
      instrumentNo: txn.instrument_no ?? null,
      instrumentDate: txn.instrument_date_text ?? ymd(txn.instrument_date),
      bankName: txn.bank_name ?? null,
      branchName: (txn as unknown as { branch_name: string | null }).branch_name ?? null,
      cardType: (txn as unknown as { card_type: string | null }).card_type ?? null,
      cardHolderName: (txn as unknown as { card_holder_name: string | null }).card_holder_name ?? null,
      cardLast4: ((txn as unknown as { card_last4: string | null }).card_last4 ?? null)?.trim() || null,
    };
    const after: Record<string, string | null> = { paymentMode: storedMode, ...next };
    const changes: Record<string, { from: string | null; to: string | null }> = {};
    for (const k of Object.keys(after)) {
      if ((before[k] ?? null) !== (after[k] ?? null)) changes[k] = { from: before[k] ?? null, to: after[k] ?? null };
    }
    if (Object.keys(changes).length === 0) throw ApiError.badRequest("Nothing was changed.");

    for (const [k, len] of [
      ["instrumentNo", 50],
      ["bankName", 50],
      ["branchName", 50],
      ["cardType", 20],
      ["cardHolderName", 50],
    ] as const) {
      if ((after[k] ?? "").length > len) throw ApiError.badRequest(`${FIELD_LABEL[k]}: at most ${len} characters.`);
    }

    await client.query(
      `UPDATE transactions SET payment_mode = $2, instrument_no = $3, instrument_date = $4::date, bank_name = $5, branch_name = $6,
              card_type = $7, card_holder_name = $8, card_last4 = $9 WHERE receipt_no = $1`,
      [
        receiptNo,
        storedMode,
        next.instrumentNo,
        next.instrumentDate,
        next.bankName,
        next.branchName,
        next.cardType,
        next.cardHolderName,
        next.cardLast4,
      ],
    );
    // The transaction ledger keeps its own copy of the mode and details.
    await client.query(`UPDATE tbl_transaction_master SET payment_mode = $2 WHERE trans_no = $1`, [receiptNo, storedMode]);
    await client.query(
      `UPDATE tbl_transaction_details d
          SET upi_cheque_cardtrans_id_neftref_no = $2, cheque_neft_date = COALESCE($3::date, d.cheque_neft_date), bank_name = $4, branch_name = $5,
              card_type = $6, card_no = $7, card_holder_name = $8, updatedatetime = now(), updateby = $9::bigint
         FROM tbl_transaction_master m
        WHERE m.trans_no = $1 AND d.trans_id = m.pk_id`,
      [
        receiptNo,
        next.instrumentNo,
        next.instrumentDate,
        next.bankName,
        next.branchName,
        next.cardType,
        next.cardLast4 ? `XXXX-XXXX-XXXX-${next.cardLast4}` : null,
        next.cardHolderName,
        by.id,
      ],
    );
    await client.query(
      `INSERT INTO payment_detail_corrections (receipt_no, changes, reason, corrected_by, corrected_by_id) VALUES ($1, $2, $3, $4, $5)`,
      [receiptNo, JSON.stringify(changes), reason.slice(0, 300), by.name, by.id],
    );
    await client.query("COMMIT");
    console.log(`[payment-correction] ${receiptNo} corrected by ${by.name}: ${Object.keys(changes).join(", ")}`);
    return { receiptNo, changes };
  } catch (err) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

export interface PaymentDetailCorrectionRow {
  id: string;
  changes: Record<string, { from: string | null; to: string | null }>;
  reason: string;
  correctedBy: string;
  correctedById: string | null;
  correctedAt: string;
}

export async function listPaymentDetailCorrections(
  receiptNo: string,
): Promise<{ labels: Record<string, string>; corrections: PaymentDetailCorrectionRow[] }> {
  const { rows } = await pool.query<PaymentDetailCorrectionRow>(
    `SELECT id::text, changes, reason, corrected_by AS "correctedBy", corrected_by_id::text AS "correctedById",
            to_char(corrected_at AT TIME ZONE 'Asia/Kolkata', 'DD-MM-YYYY HH24:MI') AS "correctedAt"
       FROM payment_detail_corrections WHERE receipt_no = $1 ORDER BY corrected_at DESC, id DESC`,
    [receiptNo],
  );
  return { labels: FIELD_LABEL, corrections: rows };
}
