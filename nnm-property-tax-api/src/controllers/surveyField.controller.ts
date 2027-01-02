import type { Request, Response } from "express";
import { z } from "zod";
import { asyncHandler } from "../middleware/asyncHandler";
import { ApiError } from "../utils/ApiError";
import {
  decideAlreadyRegistered,
  listAlreadyRegistered,
  pendingAlreadyRegisteredCount,
  reportMigRecordAlreadyRegistered,
  reportSurveyAlreadyRegistered,
} from "../services/surveyAlreadyRegistered.service";
import { wardHoldingsList, wardHoldingsWards } from "../services/wardHoldingsList.service";
import { SURVEY_STAGES, surveyStatus, surveyStatusList } from "../services/surveyStatus.service";
import { surveyProgress } from "../services/surveyProgress.service";

const reportBody = z.object({
  existingHoldingNo: z.string().trim().min(1).max(64),
  remarks: z.string().trim().max(500).optional().nullable(),
});

/** POST /admin/already-registered/mig-record/:id - the MIG (old) record is already a registered holding. */
export const postMigRecordAlreadyRegistered = asyncHandler(async (req: Request, res: Response) => {
  const id = z.coerce.number().int().positive().safeParse(req.params.id);
  const b = reportBody.safeParse(req.body ?? {});
  if (!id.success) throw ApiError.badRequest("Invalid record.");
  if (!b.success) throw ApiError.badRequest("Enter the holding number under which the property is already registered.");
  res.status(201).json(await reportMigRecordAlreadyRegistered(req.admin!, id.data, b.data.existingHoldingNo, b.data.remarks ?? null));
});

/** POST /admin/already-registered/survey/:holdingNo - the uploaded holding being surveyed is already registered. */
export const postSurveyAlreadyRegistered = asyncHandler(async (req: Request, res: Response) => {
  const h = z.string().trim().min(1).max(64).safeParse(req.params.holdingNo);
  const b = reportBody.safeParse(req.body ?? {});
  if (!h.success) throw ApiError.badRequest("Invalid holding.");
  if (!b.success) throw ApiError.badRequest("Enter the holding number under which the property is already registered.");
  res.status(201).json(await reportSurveyAlreadyRegistered(req.admin!, h.data, b.data.existingHoldingNo, b.data.remarks ?? null));
});

/** GET /admin/already-registered?status=pending|decided|all */
export const getAlreadyRegistered = asyncHandler(async (req: Request, res: Response) => {
  const s = z.enum(["pending", "decided", "all"]).catch("pending").parse(req.query.status);
  res.json(await listAlreadyRegistered(req.admin!, s));
});

export const getAlreadyRegisteredCount = asyncHandler(async (req: Request, res: Response) => {
  res.json({ pending: await pendingAlreadyRegisteredCount(req.admin!) });
});

/** POST /admin/already-registered/:id/decide - Tax Daroga: approve / reject. */
export const postDecideAlreadyRegistered = asyncHandler(async (req: Request, res: Response) => {
  const id = z.coerce.number().int().positive().safeParse(req.params.id);
  const b = z.object({ approve: z.boolean(), note: z.string().trim().max(500).optional().nullable() }).safeParse(req.body ?? {});
  if (!id.success || !b.success) throw ApiError.badRequest("Invalid request.");
  res.json(await decideAlreadyRegistered(req.admin!, id.data, b.data.approve, b.data.note ?? null));
});

/** GET /admin/ward-holdings-list/wards and /admin/ward-holdings-list?ward= */
export const getWardHoldingsWards = asyncHandler(async (req: Request, res: Response) => {
  res.json(await wardHoldingsWards(req.admin!));
});
export const getWardHoldingsList = asyncHandler(async (req: Request, res: Response) => {
  const w = z.string().trim().min(1).max(20).safeParse(req.query.ward);
  if (!w.success) throw ApiError.badRequest("Choose a ward.");
  res.json(await wardHoldingsList(req.admin!, w.data));
});

/** GET /admin/survey-progress - MIG survey entries pending at each desk, ward-wise. */
export const getSurveyProgress = asyncHandler(async (req: Request, res: Response) => {
  res.json(await surveyProgress(req.admin!));
});

/** GET /admin/survey-status - holdings needing survey (worklist + old MIG), pending at each desk, surveyor-wise. */
export const getSurveyStatus = asyncHandler(async (req: Request, res: Response) => {
  res.json(await surveyStatus(req.admin!));
});

/** GET /admin/survey-status/list?kind&stage&person - the holdings behind one count. */
export const getSurveyStatusList = asyncHandler(async (req: Request, res: Response) => {
  const q = z
    .object({ kind: z.enum(["worklist", "mig"]), stage: z.enum(SURVEY_STAGES), person: z.string().trim().min(1).max(300).optional() })
    .safeParse(req.query);
  if (!q.success) throw ApiError.badRequest("Invalid filter.");
  res.json(await surveyStatusList(req.admin!, q.data.kind, q.data.stage, q.data.person));
});
