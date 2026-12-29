import type { PoolClient } from "pg";
import { pool } from "../config/db";
import { ApiError } from "../utils/ApiError";
import { parseYearStartOrNull } from "../utils/assessmentYear";
import { propertyRepository } from "../repositories/property.repository";
import { paymentRepository, type TransactionRow } from "../repositories/payment.repository";
import { demandNoticeRepository, type DemandNoticeRow } from "../repositories/demandNotice.repository";
import { generateDemandNotice } from "./demandNotice.service";
import { cancellationRequestRepository } from "../repositories/cancellationRequest.repository";
import { propertySaveRepository } from "../repositories/propertySave.repository";
import { computeArrearsClearance } from "./arrears.service";
import { taxPaidTillYearBefore } from "./cancellationRequest.service";
import { supersedeOtherOpenNotices } from "./paidYearGuard.service";
import { reconciliationRule } from "./paymentDetails.service";
import { annualSolidWasteCharge, calculateSolidWasteCharge, solidWasteYearsDue } from "./charges.service";
import type { AdminTokenPayload } from "../types/admin.types";

/**
 * Receipt transfer to the correct holding (migration 228). A payment taken against a wrong holding number is moved -
 * the same receipt number - to the correct holding, where it settles a demand notice generated for that holding whose
 * amount equals the receipt exactly. The wrongly credited holding goes back to unpaid: its paid-till years are restored,
 * the notice the receipt paid (worked out on the wrong entry) and any later unpaid notice are cancelled, so a fresh
 * notice can be raised once its details are right. Tax Daroga enters with a reason; the Municipal Commissioner approves.
 */

const num = (v: unknown) => Math.round(Number(v ?? 0) * 100) / 100;

async function loadReceipt(receiptNo: string) {
  const txn = await paymentRepository.findByReceiptNo(receiptNo.trim());
  if (!txn) throw ApiError.notFound(`Receipt ${receiptNo} not found.`);
  if (txn.cancelled) throw ApiError.badRequest("This receipt is cancelled - it cannot be transferred.");
  return txn;
}

/** Everything about the receipt and the two holdings that must hold, checked when entered and again when approved. */
async function checkReceipt(txn: TransactionRow, toHoldingRaw: string) {
  const toHoldingNo = toHoldingRaw.trim().toUpperCase();
  if (toHoldingNo === txn.holding_no.toUpperCase()) throw ApiError.badRequest("The correct holding is the same as the one on the receipt.");
  const [from, to] = await Promise.all([
    propertyRepository.findByHoldingNo(txn.holding_no),
    propertyRepository.findByHoldingNo(toHoldingNo),
  ]);
  if (!from) throw ApiError.notFound(`Holding ${txn.holding_no} (on the receipt) not found.`);
  if (!to) throw ApiError.notFound(`Holding ${toHoldingNo} not found.`);

  // A cheque / DD not yet cleared: wait - a bounce would have to be undone on the right holding.
  const rule = reconciliationRule(txn.payment_mode);
  if (rule === "hold" && txn.reconcile_status !== "reconciled")
    throw ApiError.badRequest("This receipt is a cheque / DD not yet cleared - transfer it after it is reconciled.");
  if (await cancellationRequestRepository.findPendingForTarget("receipt", txn.receipt_no))
    throw ApiError.badRequest("A cancellation request for this receipt is pending - decide that first.");

  // A later payment on the wrong holding relied on this one - it would have to be undone first.
  const { rows: later } = await pool.query<{ receipt_no: string }>(
    `SELECT receipt_no FROM transactions WHERE holding_no = $1 AND NOT cancelled AND receipt_no <> $2 AND txn_date > $3 ORDER BY txn_date LIMIT 1`,
    [txn.holding_no, txn.receipt_no, txn.txn_date],
  );
  if (later[0])
    throw ApiError.badRequest(
      `Holding ${txn.holding_no} has a later receipt (${later[0].receipt_no}) - that has to be dealt with before this one can be moved.`,
    );
  const fromNotice = txn.demand_no ? await demandNoticeRepository.findByDemandNo(txn.demand_no) : null;
  return { from, to, fromNotice, toHoldingNo, amount: num(txn.amount_received) };
}

/** The correct holding must not have paid anything since the notice the receipt is to settle - settling an older notice
 *  then would charge the same years twice. */
async function assertNothingPaidSince(toHoldingNo: string, since: Date, label: string) {
  const { rows } = await pool.query<{ receipt_no: string }>(
    `SELECT receipt_no FROM transactions WHERE holding_no = $1 AND NOT cancelled AND txn_date >= $2 ORDER BY txn_date LIMIT 1`,
    [toHoldingNo, since],
  );
  if (rows[0])
    throw ApiError.badRequest(
      `Holding ${toHoldingNo} has paid since demand notice ${label} (receipt ${rows[0].receipt_no}) - that notice can no longer be settled. Use a backdated notice or the current notice.`,
    );
}

/** The correct holding's notice the receipt is to settle: payable, and for exactly the receipt's amount. */
function checkNotice(notice: DemandNoticeRow | null, label: string, toHoldingNo: string, txn: TransactionRow) {
  if (!notice || notice.holding_no.toUpperCase() !== toHoldingNo)
    throw ApiError.notFound(`Demand notice ${label} is not a notice of holding ${toHoldingNo}.`);
  if (notice.settled) throw ApiError.badRequest(`Demand notice ${label} is already paid.`);
  // A notice superseded by later reminders is fine: it is usually the one of the time of the payment (the mistake comes
  // to light much later). A cancelled one is not.
  if (notice.cancelled) throw ApiError.badRequest(`Demand notice ${label} is cancelled.`);
  if (notice.on_hold) throw ApiError.badRequest(`Demand notice ${label} is on hold.`);
  if (!notice.assessment_year) throw ApiError.badRequest(`Demand notice ${label} has no assessment year - generate a fresh notice.`);
  assertSameAmount(txn, num(notice.total_amount_demanded), `demand notice ${label}`, toHoldingNo);
  return notice;
}

function assertSameAmount(txn: TransactionRow, noticeAmount: number, what: string, toHoldingNo: string) {
  const receiptAmount = num(txn.amount_received);
  if (receiptAmount !== num(noticeAmount))
    throw ApiError.badRequest(
      `The amounts do not match: receipt ${txn.receipt_no} is ₹${receiptAmount.toLocaleString("en-IN")}, ${what} of ${toHoldingNo} is ₹${num(noticeAmount).toLocaleString("en-IN")}. A transfer is allowed only when they are equal.`,
    );
}

const istMonth = (d: Date) => new Date(d.getTime() + 330 * 60000).toISOString().slice(0, 7);
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const monthLabel = (ym: string) => `${MONTHS[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`;

/** The instant a backdated notice is dated: the 1st of the chosen month (10 am IST), never after the receipt itself.
 *  The month may not be later than the month the payment was made. */
function backdateInstant(txn: TransactionRow, monthIn: string | null | undefined): { ym: string; asOf: Date } {
  const receiptMonth = istMonth(new Date(txn.txn_date));
  const ym = (monthIn || receiptMonth).slice(0, 7);
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(ym)) throw ApiError.badRequest("Choose the month for the backdated notice.");
  if (ym > receiptMonth) throw ApiError.badRequest(`The backdated notice cannot be later than the payment (${monthLabel(receiptMonth)}).`);
  const first = new Date(`${ym}-01T10:00:00+05:30`);
  const paid = new Date(txn.txn_date);
  return { ym, asOf: first.getTime() < paid.getTime() ? first : new Date(paid.getTime() - 60000) };
}

/** What a backdated notice of the correct holding would demand, as of the chosen month (nothing saved). */
async function backdatedAmount(txn: TransactionRow, toHoldingNo: string, month: string | null | undefined, by: string) {
  const { ym, asOf } = backdateInstant(txn, month);
  const r = await generateDemandNotice(toHoldingNo, by, undefined, undefined, {
    backdated: { asOf, receiptNo: txn.receipt_no, dryRun: true },
  });
  const t = r.totals;
  return {
    ym,
    asOf,
    amount: num(t.grandTotal),
    breakdown: {
      currentYearTax: num(t.currentTaxBase),
      rebate: num(t.currentTaxRebate),
      lateFee: num(t.totalFineAmount),
      arrears: num(t.yearWiseArrears),
      arrearsPenalty: num(t.penalty),
      otherCharges: num(t.otherCharges),
    },
    assessmentYear: (r.property as { assessment_year?: string | null }).assessment_year ?? null,
  };
}

type Target = { toDemandNo?: string | null; backdateMonth?: string | null };
const wantsBackdate = (t: Target) => !t.toDemandNo?.trim();

const SUMMARY = `t.id, t.receipt_no, t.from_holding_no, t.from_demand_no, t.to_holding_no, t.to_demand_no, to_char(t.backdate_month, 'YYYY-MM') AS backdate_month, t.amount::float8 AS amount, t.reason, t.status,
  t.entered_by_name, t.entered_at, t.decided_by_name, t.decided_at, t.decision_remarks, t.from_paid_till_before, t.from_paid_till_after,
  tx.txn_date, tx.payment_mode, tx.instrument_no,
  pf.owner_name AS from_owner, pf.ward AS from_ward, pf.area_sqft AS from_area,
  pt.owner_name AS to_owner, pt.ward AS to_ward, pt.area_sqft AS to_area`;
const FROM = `receipt_transfers t LEFT JOIN transactions tx ON tx.receipt_no = t.receipt_no
  LEFT JOIN properties pf ON pf.holding_no = t.from_holding_no LEFT JOIN properties pt ON pt.holding_no = t.to_holding_no`;

/** Tax Daroga: what the transfer would do, checked - before it is entered. Either an existing notice of the correct
 *  holding, or (no notice number) a notice backdated to a month, made when the Commissioner approves. */
export async function previewTransfer(receiptNo: string, toHoldingNo: string, target: Target, by = "preview") {
  const txn = await loadReceipt(receiptNo);
  const c = await checkReceipt(txn, toHoldingNo);
  let to: {
    noticeNo: string | null;
    noticeAmount: number;
    paidTillAfter: string | null;
    backdateMonth: string | null;
    backdateLabel: string | null;
    breakdown: unknown;
  };
  if (wantsBackdate(target)) {
    const b = await backdatedAmount(txn, c.toHoldingNo, target.backdateMonth, by);
    assertSameAmount(txn, b.amount, `a notice backdated to ${monthLabel(b.ym)}`, c.toHoldingNo);
    to = {
      noticeNo: null,
      noticeAmount: b.amount,
      paidTillAfter: b.assessmentYear,
      backdateMonth: b.ym,
      backdateLabel: monthLabel(b.ym),
      breakdown: b.breakdown,
    };
  } else {
    const n = checkNotice(
      await demandNoticeRepository.findByDemandNo(target.toDemandNo!.trim()),
      target.toDemandNo!.trim(),
      c.toHoldingNo,
      txn,
    );
    if (n.superseded) await assertNothingPaidSince(c.toHoldingNo, n.notice_date, n.demand_no);
    to = {
      noticeNo: n.demand_no,
      noticeAmount: num(n.total_amount_demanded),
      paidTillAfter: n.part_payment && n.paid_through_year ? n.paid_through_year : n.assessment_year,
      backdateMonth: null,
      backdateLabel: null,
      breakdown: null,
    };
  }
  const fromAdvancedTo = c.fromNotice
    ? c.fromNotice.part_payment && c.fromNotice.paid_through_year
      ? c.fromNotice.paid_through_year
      : c.fromNotice.assessment_year
    : null;
  return {
    receipt: {
      receiptNo: txn.receipt_no,
      date: txn.txn_date,
      paymentMode: txn.payment_mode,
      amount: c.amount,
      instrumentNo: txn.instrument_no,
      demandNo: txn.demand_no,
    },
    from: {
      holdingNo: c.from.holding_no,
      ownerName: c.from.owner_name,
      ward: c.from.ward,
      areaSqft: c.from.area_sqft,
      taxPaidTillYear: c.from.tax_paid_till_year,
      paidTillAfter:
        c.fromNotice?.assessment_year && c.from.tax_paid_till_year === fromAdvancedTo
          ? taxPaidTillYearBefore(txn, c.fromNotice.assessment_year)
          : c.from.tax_paid_till_year,
    },
    to: {
      holdingNo: c.to.holding_no,
      ownerName: c.to.owner_name,
      ward: c.to.ward,
      areaSqft: c.to.area_sqft,
      taxPaidTillYear: c.to.tax_paid_till_year,
      ...to,
    },
  };
}

export async function submitTransfer(
  admin: AdminTokenPayload,
  input: { receiptNo: string; toHoldingNo: string; toDemandNo?: string | null; backdateMonth?: string | null; reason: string },
) {
  const reason = input.reason.trim();
  if (reason.length < 10) throw ApiError.badRequest("Write the reason for the transfer (at least 10 characters).");
  const p = await previewTransfer(input.receiptNo, input.toHoldingNo, input, admin.displayName);
  const { rows: dup } = await pool.query(`SELECT 1 FROM receipt_transfers WHERE receipt_no = $1 AND status = 'pending'`, [
    p.receipt.receiptNo,
  ]);
  if (dup.length) throw ApiError.badRequest("A transfer of this receipt is already waiting for approval.");
  const { rows } = await pool.query<{ id: string }>(
    `INSERT INTO receipt_transfers (receipt_no, from_holding_no, from_demand_no, to_holding_no, to_demand_no, backdate_month, amount, reason,
                                    entered_by_username, entered_by_name)
     VALUES ($1,$2,$3,$4,$5,$6::date,$7,$8,$9,$10) RETURNING id`,
    [
      p.receipt.receiptNo,
      p.from.holdingNo,
      p.receipt.demandNo,
      p.to.holdingNo,
      p.to.noticeNo,
      p.to.backdateMonth ? `${p.to.backdateMonth}-01` : null,
      p.receipt.amount,
      reason,
      admin.username,
      admin.displayName,
    ],
  );
  return { id: Number(rows[0]!.id) };
}

export async function listTransfers(status?: "pending" | "approved" | "rejected") {
  const { rows } = await pool.query(
    `SELECT ${SUMMARY} FROM ${FROM} ${status ? "WHERE t.status = $1" : ""} ORDER BY t.entered_at DESC LIMIT 300`,
    status ? [status] : [],
  );
  return rows;
}

export async function transferPendingCount() {
  const { rows } = await pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM receipt_transfers WHERE status = 'pending'`);
  return rows[0]?.n ?? 0;
}

async function claim(client: PoolClient, id: number, status: "approved" | "rejected", admin: AdminTokenPayload, remarks: string | null) {
  const { rows } = await client.query<{
    receipt_no: string;
    to_holding_no: string;
    to_demand_no: string | null;
    backdate_month: string | null;
    reason: string;
    entered_by_name: string;
  }>(
    `UPDATE receipt_transfers SET status = $2, decided_by_username = $3, decided_by_name = $4, decided_at = now(), decision_remarks = $5
      WHERE id = $1 AND status = 'pending' RETURNING receipt_no, to_holding_no, to_demand_no, to_char(backdate_month, 'YYYY-MM') AS backdate_month, reason, entered_by_name`,
    [id, status, admin.username, admin.displayName, remarks],
  );
  if (!rows[0]) throw ApiError.badRequest("This transfer is not waiting for approval (already decided?).");
  return rows[0];
}

/** Municipal Commissioner: move the receipt. All in one database transaction. */
export async function approveTransfer(admin: AdminTokenPayload, id: number, remarks: string | null) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const t = await claim(client, id, "approved", admin, remarks);
    const txn = await loadReceipt(t.receipt_no);
    const r = await checkReceipt(txn, t.to_holding_no);
    let toNotice: DemandNoticeRow | null;
    let noticeLabel: string;
    if (t.to_demand_no) {
      toNotice = await demandNoticeRepository.findByDemandNo(t.to_demand_no);
      noticeLabel = t.to_demand_no;
    } else {
      // The backdated notice is made now, inside this transaction, and settled by the receipt below.
      const { asOf, ym } = backdateInstant(txn, t.backdate_month);
      const made = await generateDemandNotice(r.toHoldingNo, admin.displayName, undefined, undefined, {
        backdated: { asOf, receiptNo: txn.receipt_no, client },
      });
      const { rows: nr } = await client.query<DemandNoticeRow>(`SELECT * FROM demand_notices WHERE demand_no = $1`, [made.demandNo]);
      toNotice = nr[0] ?? null;
      noticeLabel = `${made.demandNo} (backdated to ${monthLabel(ym)})`;
      await client.query(`UPDATE receipt_transfers SET to_demand_no = $2 WHERE id = $1`, [id, made.demandNo]);
    }
    const c = { ...r, notice: checkNotice(toNotice, noticeLabel, r.toHoldingNo, txn) };
    if (c.notice.superseded) await assertNothingPaidSince(r.toHoldingNo, c.notice.notice_date, c.notice.demand_no);
    const fromNo = c.from.holding_no;
    const toNo = c.to.holding_no;
    const note = `Receipt ${txn.receipt_no} transferred from holding ${fromNo} to ${toNo} (transfer no. ${id}): ${t.reason}`;

    // --- 1. The wrong holding goes back to unpaid. -------------------------------------------------------------------
    const paidBefore = c.from.tax_paid_till_year;
    await demandNoticeRepository.cancelUnsettledGeneratedSince(
      fromNo,
      txn.txn_date,
      txn.demand_no,
      `Cancelled automatically: ${note}`,
      client,
    );
    if (txn.demand_no && c.fromNotice) {
      await demandNoticeRepository.revertToUnsettled(txn.demand_no, client);
      // Worked out on the wrong entry - not payable again; a fresh notice is raised once the holding's details are right.
      await demandNoticeRepository.cancel(txn.demand_no, `Cancelled: ${note}`, client);
      if (c.fromNotice.assessment_year) {
        const advancedTo =
          c.fromNotice.part_payment && c.fromNotice.paid_through_year ? c.fromNotice.paid_through_year : c.fromNotice.assessment_year;
        await paymentRepository.revertTaxPaidTillYear(fromNo, taxPaidTillYearBefore(txn, c.fromNotice.assessment_year), advancedTo, client);
      }
    }
    await client.query(
      `UPDATE properties p SET solid_waste_paid_till_year = l.previous_paid_till_year
         FROM solid_waste_payment_log l
        WHERE l.receipt_no = $1 AND l.holding_no = $2 AND p.holding_no = l.holding_no AND p.solid_waste_paid_till_year = l.new_paid_till_year`,
      [txn.receipt_no, fromNo],
    );
    await client.query(`DELETE FROM solid_waste_payment_log WHERE receipt_no = $1 AND holding_no = $2`, [txn.receipt_no, fromNo]);
    const { rows: fromNow } = await client.query<{ tax_paid_till_year: string | null }>(
      `SELECT tax_paid_till_year FROM properties WHERE holding_no = $1`,
      [fromNo],
    );

    // --- 2. The receipt settles the correct holding's notice (as a payment would). --------------------------------------
    const to = c.to;
    const notice = c.notice;
    const isPart = notice.part_payment && !!notice.paid_through_year;
    const paidThroughYear = isPart ? notice.paid_through_year! : notice.assessment_year!;
    const throughYearNum = isPart ? parseYearStartOrNull(notice.paid_through_year)! : parseYearStartOrNull(notice.assessment_year)! - 1;
    const stages = await propertyRepository.findTaxHistoryByHoldingNo(toNo);
    const clearance = computeArrearsClearance(to, stages, throughYearNum);
    const settled = await demandNoticeRepository.markSettled(notice.demand_no, txn.receipt_no, client, true);
    if (!settled)
      throw ApiError.badRequest(
        `Demand notice ${notice.demand_no} can no longer be settled - it may have just been paid, cancelled or superseded.`,
      );
    await client.query(
      `UPDATE transactions
          SET holding_no = $2, demand_no = $3, transferred_from_holding_no = $4,
              arrear_periods_paid = $5, arrear_stages_paid = $6::jsonb, previous_tax_paid_till_year = $7,
              arv = $8, vacant_arv = $9, current_year_tax_net = $10, previous_years_tax_base = $11, total_fine_amount = $12,
              other_charges = $13, floor_breakdown = $14::jsonb, area_rebate = $15, area_rebate_reason = $16, amount_demanded = $17
        WHERE receipt_no = $1`,
      [
        txn.receipt_no,
        toNo,
        notice.demand_no,
        fromNo,
        clearance.stages.length > 0
          ? `${clearance.stages[0]!.period.split(" to ")[0]} to ${clearance.stages[clearance.stages.length - 1]!.period.split(" to ").pop()}`
          : null,
        JSON.stringify(clearance.stages),
        to.tax_paid_till_year,
        notice.arv,
        notice.vacant_arv,
        notice.current_year_tax_net,
        notice.previous_years_tax_base,
        notice.total_fine_amount,
        notice.other_charges,
        JSON.stringify(notice.floor_breakdown ?? null),
        notice.area_rebate,
        notice.area_rebate_reason,
        num(notice.total_amount_demanded),
      ],
    );
    await paymentRepository.updateTaxPaidTillYear(toNo, paidThroughYear, client);
    await supersedeOtherOpenNotices(toNo, notice.demand_no, client);
    const solidWasteLeftOut = !!(notice.snapshot as { totals?: { solidWasteNotIncluded?: unknown } } | null)?.totals?.solidWasteNotIncluded;
    if (!isPart && !solidWasteLeftOut && solidWasteYearsDue(to) > 0 && annualSolidWasteCharge(to) > 0) {
      await client.query(
        `INSERT INTO solid_waste_payment_log (receipt_no, holding_no, previous_paid_till_year, new_paid_till_year, amount) VALUES ($1,$2,$3,$4,$5)`,
        [txn.receipt_no, toNo, to.solid_waste_paid_till_year ?? null, to.assessment_year, calculateSolidWasteCharge(to)],
      );
      await client.query(`UPDATE properties SET solid_waste_paid_till_year = $2 WHERE holding_no = $1`, [toNo, to.assessment_year]);
    }
    // The ledger row and the frozen receipt follow the holding; the reprint shows the correct holding, with the note.
    await client.query(
      `UPDATE tbl_transaction_master SET prop_pk_id = $2, remarks = left(coalesce(remarks, '') || $3, 200) WHERE trans_no = $1`,
      [txn.receipt_no, (to as unknown as { pk_id?: number | null }).pk_id ?? null, ` | Transferred from ${fromNo} (no. ${id})`],
    );
    if (txn.receipt_snapshot) {
      const snap = txn.receipt_snapshot as Record<string, unknown>;
      const prop = (snap.property ?? {}) as Record<string, unknown>;
      const keys = [
        "holding_no",
        "old_holding_no",
        "owner_name",
        "relation_type",
        "relation_name",
        "mobile_no",
        "area_sqft",
        "address",
        "ward",
        "road_type",
        "rain_water_harvesting",
        "assessment_year",
      ];
      const toProp = to as unknown as Record<string, unknown>;
      const newSnap = {
        ...snap,
        demandNo: notice.demand_no,
        arrearStagesPaid: clearance.stages,
        property: { ...prop, ...Object.fromEntries(keys.map((k) => [k, toProp[k] ?? null])) },
        transferredFrom: { holdingNo: fromNo, transferNo: id, approvedBy: admin.displayName, approvedOn: new Date().toISOString() },
      };
      await client.query(`UPDATE transactions SET receipt_snapshot = $2 WHERE receipt_no = $1`, [txn.receipt_no, JSON.stringify(newSnap)]);
    }

    // --- 3. The record. ------------------------------------------------------------------------------------------------------
    await client.query(`UPDATE receipt_transfers SET from_paid_till_before = $2, from_paid_till_after = $3 WHERE id = $1`, [
      id,
      paidBefore,
      fromNow[0]?.tax_paid_till_year ?? null,
    ]);
    for (const [h, what] of [
      [
        fromNo,
        `Receipt ${txn.receipt_no} (₹${c.amount}) moved to holding ${toNo}; paid till restored to ${fromNow[0]?.tax_paid_till_year ?? "-"}. Correct this holding's details, then generate a fresh demand notice.`,
      ],
      [
        toNo,
        `Receipt ${txn.receipt_no} (₹${c.amount}, paid on ${new Date(txn.txn_date).toLocaleDateString("en-IN")}) moved here from holding ${fromNo}; settles notice ${notice.demand_no}; paid till ${paidThroughYear}.`,
      ],
    ] as const) {
      const version = await propertySaveRepository.nextHistoryVersion(h, client);
      await propertySaveRepository.insertHistory(
        h,
        version,
        "Updated",
        "Receipt transfer",
        `${what} Entered by ${t.entered_by_name}, approved by ${admin.displayName}.`,
        admin.displayName,
        { receiptTransferId: id, reason: t.reason, approvalRemarks: remarks },
        client,
      );
    }
    await client.query("COMMIT");
    return {
      approved: true,
      fromHoldingNo: fromNo,
      fromPaidTill: fromNow[0]?.tax_paid_till_year ?? null,
      toHoldingNo: toNo,
      toPaidTill: paidThroughYear,
    };
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

export async function rejectTransfer(admin: AdminTokenPayload, id: number, reason: string) {
  const client = await pool.connect();
  try {
    await claim(client, id, "rejected", admin, reason);
    return { rejected: true };
  } finally {
    client.release();
  }
}
