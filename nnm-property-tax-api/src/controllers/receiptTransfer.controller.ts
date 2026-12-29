import type { Request, Response } from "express";
import { z } from "zod";
import { asyncHandler } from "../middleware/asyncHandler";
import { ApiError } from "../utils/ApiError";
import {
  approveTransfer,
  listTransfers,
  previewTransfer,
  rejectTransfer,
  submitTransfer,
  transferPendingCount,
} from "../services/receiptTransfer.service";

const ids = z.object({
  receiptNo: z.string().trim().min(1).max(40),
  toHoldingNo: z.string().trim().min(1).max(32),
  /** An existing notice of the correct holding - or leave it out for a notice backdated to backdateMonth (YYYY-MM; default: the payment's month). */
  toDemandNo: z.string().trim().max(40).nullish(),
  backdateMonth: z
    .string()
    .regex(/^\d{4}-\d{2}$/)
    .nullish(),
});
const idParam = (v: unknown) => {
  const r = z.coerce.number().int().positive().safeParse(v);
  if (!r.success) throw ApiError.notFound("Not found.");
  return r.data;
};

/** POST /admin/receipt-transfers/preview { receiptNo, toHoldingNo, toDemandNo | backdateMonth } - Tax Daroga: what the transfer would do. */
export const postTransferPreview = asyncHandler(async (req: Request, res: Response) => {
  const b = ids.safeParse(req.body);
  if (!b.success)
    throw ApiError.badRequest(
      "Enter the receipt number, the correct holding number and its demand notice number (or the month to backdate to).",
    );
  res.json(await previewTransfer(b.data.receiptNo, b.data.toHoldingNo, b.data, req.admin!.displayName));
});

/** POST /admin/receipt-transfers { receiptNo, toHoldingNo, toDemandNo, reason } - Tax Daroga */
export const postTransfer = asyncHandler(async (req: Request, res: Response) => {
  const b = ids.extend({ reason: z.string().max(1000) }).safeParse(req.body);
  if (!b.success)
    throw ApiError.badRequest(
      "Enter the receipt number, the correct holding, its demand notice (or the month to backdate to) and the reason.",
    );
  res.status(201).json(await submitTransfer(req.admin!, b.data));
});

/** GET /admin/receipt-transfers?status= */
export const getTransfers = asyncHandler(async (req: Request, res: Response) => {
  const s = z
    .enum(["pending", "approved", "rejected"])
    .optional()
    .safeParse(req.query.status || undefined);
  res.json({ transfers: await listTransfers(s.success ? s.data : undefined), pending: await transferPendingCount() });
});

/** POST /admin/receipt-transfers/:id/approve { remarks? } - Municipal Commissioner */
export const postTransferApprove = asyncHandler(async (req: Request, res: Response) => {
  const remarks = typeof req.body?.remarks === "string" && req.body.remarks.trim() ? req.body.remarks.trim().slice(0, 1000) : null;
  res.json(await approveTransfer(req.admin!, idParam(req.params.id), remarks));
});

/** POST /admin/receipt-transfers/:id/reject { reason } - Municipal Commissioner */
export const postTransferReject = asyncHandler(async (req: Request, res: Response) => {
  const reason = typeof req.body?.reason === "string" ? req.body.reason.trim() : "";
  if (reason.length < 3) throw ApiError.badRequest("Give the reason for rejecting.");
  res.json(await rejectTransfer(req.admin!, idParam(req.params.id), reason.slice(0, 1000)));
});
