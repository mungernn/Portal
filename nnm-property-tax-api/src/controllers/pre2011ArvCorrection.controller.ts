import type { Request, Response } from "express";
import { z } from "zod";
import { asyncHandler } from "../middleware/asyncHandler";
import { ApiError } from "../utils/ApiError";
import {
  approveCorrection,
  correctionLookup,
  correctionPendingCount,
  getProof,
  listCorrections,
  rejectCorrection,
  submitCorrection,
} from "../services/pre2011ArvCorrection.service";

const idParam = (v: unknown) => {
  const r = z.coerce.number().int().positive().safeParse(v);
  if (!r.success) throw ApiError.notFound("Not found.");
  return r.data;
};
const proof = z.object({ base64: z.string().min(1), mimeType: z.string().max(64), fileName: z.string().max(255).default("") });

/** GET /admin/pre2011-arv/corrections/holding/:holdingNo - pre-2011 periods with the ARV on record, and earlier corrections. */
export const getCorrectionHolding = asyncHandler(async (req: Request, res: Response) => {
  const h = z.string().trim().min(1).max(32).safeParse(req.params.holdingNo);
  if (!h.success) throw ApiError.badRequest("Invalid holding number.");
  res.json(await correctionLookup(h.data));
});

/** GET /admin/pre2011-arv/corrections?status= */
export const getCorrections = asyncHandler(async (req: Request, res: Response) => {
  const s = z
    .enum(["pending", "approved", "rejected"])
    .optional()
    .safeParse(req.query.status || undefined);
  res.json({ corrections: await listCorrections(s.success ? s.data : undefined), pending: await correctionPendingCount() });
});

/** GET /admin/pre2011-arv/corrections/proofs/:id - a proof (office order / demand register photo), inline. */
export const getCorrectionProof = asyncHandler(async (req: Request, res: Response) => {
  const p = await getProof(idParam(req.params.id));
  res.setHeader("Content-Type", p.mime_type);
  res.setHeader("Content-Disposition", `inline; filename="${p.file_name.replace(/[^\w.-]/g, "_")}"`);
  res.send(p.file_data);
});

/** POST /admin/pre2011-arv/corrections { holdingNo, lines, basis, officeOrderNo, officeOrderDate, officeOrder, demandRegister } - Tax Daroga */
export const postCorrection = asyncHandler(async (req: Request, res: Response) => {
  const b = z
    .object({
      holdingNo: z.string().trim().min(1).max(32),
      lines: z
        .array(
          z.object({
            period: z.string().max(40),
            newArv: z.coerce.number().positive().max(1e9),
            // A part of the period (the ARV changed within it); both absent = the whole period.
            fromYear: z.coerce.number().int().min(1900).max(2010).nullish(),
            toYear: z.coerce.number().int().min(1900).max(2010).nullish(),
          }),
        )
        .min(1)
        .max(40),
      basis: z.string().max(2000),
      officeOrderNo: z.string().max(100),
      officeOrderDate: z.string().max(10),
      officeOrder: proof,
      demandRegister: proof,
    })
    .safeParse(req.body);
  if (!b.success) throw ApiError.badRequest(b.error.issues[0]?.message ?? "Fill in every field and upload both proofs.");
  res.status(201).json(await submitCorrection(req.admin!, b.data.holdingNo, b.data));
});

/** POST /admin/pre2011-arv/corrections/:id/approve { remarks? } - Municipal Commissioner */
export const postCorrectionApprove = asyncHandler(async (req: Request, res: Response) => {
  const remarks = typeof req.body?.remarks === "string" && req.body.remarks.trim() ? req.body.remarks.trim().slice(0, 1000) : null;
  res.json(await approveCorrection(req.admin!, idParam(req.params.id), remarks));
});

/** POST /admin/pre2011-arv/corrections/:id/reject { reason } - Municipal Commissioner */
export const postCorrectionReject = asyncHandler(async (req: Request, res: Response) => {
  const reason = typeof req.body?.reason === "string" ? req.body.reason.trim() : "";
  if (reason.length < 3) throw ApiError.badRequest("Give the reason for rejecting.");
  res.json(await rejectCorrection(req.admin!, idParam(req.params.id), reason.slice(0, 1000)));
});
