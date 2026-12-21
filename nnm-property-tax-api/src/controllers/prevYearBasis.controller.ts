import type { Request, Response } from "express";
import { z } from "zod";
import { asyncHandler } from "../middleware/asyncHandler";
import { ApiError } from "../utils/ApiError";
import { getPrevYearBasis, setPrevYearBasis } from "../services/prevYearBasis.service";

const holding = (req: Request) => {
  const h = String(req.params.holdingNo ?? "").trim();
  if (!h || h.length > 60) throw ApiError.badRequest("Enter a holding number.");
  return h;
};

/** GET /admin/prev-year-basis/:holdingNo - imported and survey figures for each unpaid previous year, and the current choice. */
export const getPrevYearBasisHandler = asyncHandler(async (req: Request, res: Response) => {
  res.json(await getPrevYearBasis(holding(req)));
});

/** POST /admin/prev-year-basis/:holdingNo { basis, reason } - Tax Daroga only. */
export const postPrevYearBasisHandler = asyncHandler(async (req: Request, res: Response) => {
  const p = z
    .object({ basis: z.enum(["imported", "survey"]), reason: z.string().trim().min(5, "Give a reason (at least 5 characters).").max(500) })
    .safeParse(req.body);
  if (!p.success) throw ApiError.badRequest(p.error.issues[0]?.message ?? "Choose the figures and give a reason.");
  res.json(await setPrevYearBasis(holding(req), p.data.basis, p.data.reason, req.admin!));
});
