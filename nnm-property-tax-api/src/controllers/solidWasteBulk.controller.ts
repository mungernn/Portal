import type { Request, Response } from "express";
import { z } from "zod";
import { asyncHandler } from "../middleware/asyncHandler";
import { ApiError } from "../utils/ApiError";
import { applyUserChargeMapping, startUserChargeNoticeRefresh, userChargeMappingOverview } from "../services/solidWasteBulk.service";

/** GET /admin/user-charge-mapping */
export const getUserChargeMapping = asyncHandler(async (_req: Request, res: Response) => {
  res.json(await userChargeMappingOverview());
});

/** POST /admin/user-charge-mapping/apply - Municipal Commissioner only. */
export const postUserChargeMapping = asyncHandler(async (req: Request, res: Response) => {
  const p = z
    .object({
      mappings: z
        .array(z.object({ from: z.string().max(300), to: z.string().min(1).max(300) }))
        .min(1)
        .max(500),
    })
    .safeParse(req.body);
  if (!p.success) throw ApiError.badRequest("Choose a new category for at least one user type.");
  res.json(await applyUserChargeMapping(p.data.mappings, req.admin!.displayName));
});

/** POST /admin/user-charge-mapping/reissue-notices - re-issue notices printed at the old user charge. */
export const postUserChargeReissue = asyncHandler(async (req: Request, res: Response) => {
  res.json(await startUserChargeNoticeRefresh(req.admin!.displayName));
});
