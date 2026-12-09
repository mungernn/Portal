import type { Request, Response } from "express";
import { z } from "zod";
import { asyncHandler } from "../middleware/asyncHandler";
import { ApiError } from "../utils/ApiError";
import { searchReceipts } from "../services/receiptSearch.service";

/** GET /admin/receipt-search?q=<receipt number> */
export const getReceiptSearch = asyncHandler(async (req: Request, res: Response) => {
  const p = z.object({ q: z.string().trim().min(1).max(100) }).safeParse(req.query);
  if (!p.success) throw ApiError.badRequest("Enter a receipt number.");
  res.json(await searchReceipts(p.data.q, req.admin!.role));
});
