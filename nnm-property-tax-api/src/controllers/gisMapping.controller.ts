import type { Request, Response } from "express";
import { z } from "zod";
import { asyncHandler } from "../middleware/asyncHandler";
import { ApiError } from "../utils/ApiError";
import * as gis from "../services/gisMapping.service";

const idParam = (v: unknown) => {
  const r = z.coerce.number().int().positive().safeParse(v);
  if (!r.success) throw ApiError.notFound("Not found.");
  return r.data;
};
const parse = <T>(schema: z.ZodType<T>, body: unknown, msg: string): T => {
  const r = schema.safeParse(body);
  if (!r.success) throw ApiError.badRequest(msg);
  return r.data;
};

const ring = z
  .array(z.tuple([z.number(), z.number()]))
  .min(3)
  .max(20000);
const feature = z.object({
  sourceId: z.string().min(1).max(60),
  parcelId: z.string().max(60).nullish(),
  ward: z.string().max(30).nullish(),
  roadName: z.string().max(1000).nullish(),
  locality: z.string().max(2000).nullish(),
  landUse: z.string().max(1000).nullish(),
  label: z.string().max(1000).nullish(),
  plateNo: z.string().max(60).nullish(),
  areaSqft: z.number().nullish(),
  attrs: z.record(z.string(), z.unknown()).optional(),
  rings: z.array(ring).min(1).max(200),
});

/** POST /admin/gis/imports { layer, fileName, total } */
export const postGisImportStart = asyncHandler(async (req: Request, res: Response) => {
  const b = parse(
    z.object({ layer: z.enum(["parcel", "building"]), fileName: z.string().min(1).max(255), total: z.number().int().min(1).max(500000) }),
    req.body,
    "Layer, file name and feature count are needed.",
  );
  res.status(201).json(await gis.startImport(req.admin!, b.layer, b.fileName, b.total));
});

/** POST /admin/gis/imports/:id/batch { features: [...] } (up to 2000 per batch) */
export const postGisImportBatch = asyncHandler(async (req: Request, res: Response) => {
  const b = parse(
    z.object({ features: z.array(feature).min(1).max(2000) }),
    req.body,
    "The batch of polygons is not in the expected form.",
  );
  res.json(await gis.importBatch(req.admin!, idParam(req.params.id), b.features));
});

/** POST /admin/gis/imports/:id/finish */
export const postGisImportFinish = asyncHandler(async (req: Request, res: Response) => {
  res.json(await gis.finishImport(idParam(req.params.id)));
});

export const getGisImports = asyncHandler(async (_req: Request, res: Response) => {
  res.json({ imports: await gis.listImports() });
});

/** GET /admin/gis/wards/:ward/polygons */
export const getGisWardPolygons = asyncHandler(async (req: Request, res: Response) => {
  res.json(await gis.wardPolygons(req.admin!, String(req.params.ward ?? "")));
});

/** GET /admin/gis/search?q= */
export const getGisSearch = asyncHandler(async (req: Request, res: Response) => {
  res.json({ polygons: await gis.searchPolygons(req.admin!, String(req.query.q ?? "")) });
});

/** GET /admin/gis/holdings/:holdingNo */
export const getGisHolding = asyncHandler(async (req: Request, res: Response) => {
  res.json(await gis.holdingLookup(String(req.params.holdingNo ?? "")));
});

/** GET /admin/gis/my-wards - the ATPS's own wards (all wards with polygons for the others) */
export const getGisMyWards = asyncHandler(async (req: Request, res: Response) => {
  const progress = await gis.wardProgress(req.admin!);
  res.json({ wards: progress.map((p) => p.ward), progress, pending: await gis.pendingCount() });
});

/** POST /admin/gis/polygons/:id/map { holdingNo, remarks? } - ATPS */
export const postGisMap = asyncHandler(async (req: Request, res: Response) => {
  const b = parse(
    z.object({ holdingNo: z.string().trim().min(1).max(32), remarks: z.string().max(1000).nullish() }),
    req.body,
    "Enter the holding number.",
  );
  res.status(201).json(await gis.requestMap(req.admin!, idParam(req.params.id), b.holdingNo, b.remarks ?? null));
});

/** POST /admin/gis/polygons/:id/unmap { reason } - ATPS */
export const postGisUnmap = asyncHandler(async (req: Request, res: Response) => {
  const b = parse(z.object({ reason: z.string().max(1000) }), req.body, "Write why the mapping is wrong.");
  res.status(201).json(await gis.requestUnmap(req.admin!, idParam(req.params.id), b.reason));
});

/** POST /admin/gis/polygons/:id/floor-copy { floorLabel, originalFloorLabel? } - ATPS */
export const postGisFloorCopy = asyncHandler(async (req: Request, res: Response) => {
  const b = parse(
    z.object({ floorLabel: z.string().max(60), originalFloorLabel: z.string().max(60).nullish() }),
    req.body,
    "Write the floor for the copy.",
  );
  res.status(201).json(await gis.createFloorCopy(req.admin!, idParam(req.params.id), b.floorLabel, b.originalFloorLabel ?? null));
});

/** DELETE /admin/gis/polygons/:id - ATPS: an unused floor copy */
export const deleteGisFloorCopy = asyncHandler(async (req: Request, res: Response) => {
  res.json(await gis.deleteFloorCopy(req.admin!, idParam(req.params.id)));
});

/** GET /admin/gis/requests?status=&ward= */
export const getGisRequests = asyncHandler(async (req: Request, res: Response) => {
  const q = (k: string) => (typeof req.query[k] === "string" ? (req.query[k] as string) : undefined);
  res.json({
    requests: await gis.listRequests(req.admin!, { status: q("status"), ward: q("ward"), limit: Number(q("limit")) || undefined }),
    pending: await gis.pendingCount(),
  });
});

/** POST /admin/gis/requests/:id/withdraw - ATPS: own waiting request */
export const postGisWithdraw = asyncHandler(async (req: Request, res: Response) => {
  res.json(await gis.withdrawRequest(req.admin!, idParam(req.params.id)));
});

/** POST /admin/gis/requests/decide { ids, approve, remarks? } - Assistant Architect */
export const postGisDecide = asyncHandler(async (req: Request, res: Response) => {
  const b = parse(
    z.object({ ids: z.array(z.number().int().positive()).min(1).max(1000), approve: z.boolean(), remarks: z.string().max(1000).nullish() }),
    req.body,
    "Select the requests to decide.",
  );
  res.json(await gis.decideRequests(req.admin!, b.ids, b.approve, b.remarks ?? null));
});

/** GET /admin/gis/atps - every ATPS with their wards */
export const getGisAtps = asyncHandler(async (_req: Request, res: Response) => {
  res.json({ atps: await gis.listAtpsWithWards() });
});

/** POST /admin/gis/atps/:username/wards { wards } - Commissioner */
export const postGisAtpsWards = asyncHandler(async (req: Request, res: Response) => {
  const b = parse(z.object({ wards: z.array(z.string().max(16)).max(200) }), req.body, "Select the wards.");
  res.json(await gis.setAtpsWards(String(req.params.username ?? ""), b.wards, req.admin!.displayName));
});
