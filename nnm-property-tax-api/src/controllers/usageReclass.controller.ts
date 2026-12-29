import type { Request, Response } from "express";
import { z } from "zod";
import { asyncHandler } from "../middleware/asyncHandler";
import { ApiError } from "../utils/ApiError";
import { cmDecide, listReviews, reviewCounts, tdDecide } from "../services/usageReclass.service";

/** GET /admin/usage-reviews?status=&ward=&q= */
export const getUsageReviews = asyncHandler(async (req: Request, res: Response) => {
  const q = (k: string) => (typeof req.query[k] === "string" ? (req.query[k] as string) : undefined);
  res.json(await listReviews({ status: q("status"), ward: q("ward"), q: q("q"), limit: Number(q("limit")) || undefined }));
});

/** GET /admin/usage-reviews/counts */
export const getUsageReviewCounts = asyncHandler(async (_req: Request, res: Response) => {
  res.json(await reviewCounts());
});

/** POST /admin/usage-reviews/td-decide { ids, decision: "change" | "no_change", usage?, remarks? } - Tax Daroga */
export const postUsageReviewTd = asyncHandler(async (req: Request, res: Response) => {
  const b = z
    .object({
      ids: z.array(z.number().int().positive()).min(1).max(1000),
      decision: z.enum(["change", "no_change"]),
      usage: z.string().max(255).nullish(),
      remarks: z.string().max(1000).nullish(),
    })
    .safeParse(req.body);
  if (!b.success) throw ApiError.badRequest("Select the floors and the decision.");
  res.json(await tdDecide(req.admin!, b.data.ids, b.data.decision, b.data.usage ?? null, b.data.remarks ?? null));
});

/** POST /admin/usage-reviews/cm-decide { ids, approve, remarks? } - City Manager */
export const postUsageReviewCm = asyncHandler(async (req: Request, res: Response) => {
  const b = z
    .object({ ids: z.array(z.number().int().positive()).min(1).max(1000), approve: z.boolean(), remarks: z.string().max(1000).nullish() })
    .safeParse(req.body);
  if (!b.success) throw ApiError.badRequest("Select the floors and the decision.");
  res.json(await cmDecide(req.admin!, b.data.ids, b.data.approve, b.data.remarks ?? null));
});
