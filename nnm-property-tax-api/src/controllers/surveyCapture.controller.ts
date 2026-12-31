import type { Request, Response } from "express";
import { z } from "zod";
import { asyncHandler } from "../middleware/asyncHandler";
import { ApiError } from "../utils/ApiError";
import { describeInputError } from "../utils/describeInputError";
import { holdingNoSchema } from "../utils/holdingNoSchema";
import { propertySaveSchema } from "./propertySave.controller";
import {
  capturePhotoFile,
  createCapture,
  getCapture,
  listForOperator,
  operatorCounts,
  operatorEnter,
  operatorResubmit,
  surveyorPendingCounts,
} from "../services/surveyCapture.service";
import { addHoldingNote, holdingNotePdf, listHoldingNotes } from "../services/holdingNotes.service";

const idOf = (v: unknown) => {
  const r = z.coerce.number().int().positive().safeParse(v);
  if (!r.success) throw ApiError.notFound("Not found.");
  return r.data;
};

/** POST /admin/survey-captures - Tax Surveyor / MIG Surveyor: GPS + photo of a surveyed holding, to the counter operator. */
export const postSurveyCapture = asyncHandler(async (req: Request, res: Response) => {
  const b = z
    .object({
      holdingNo: z.string().trim().max(32).nullish(),
      migRecordId: z.number().int().positive().nullish(),
      gpsLat: z.number(),
      gpsLng: z.number(),
      gpsAccuracy: z.number().nonnegative().nullish(),
      photoBase64Data: z.string().min(1).max(14_000_000),
      photoMimeType: z.string().max(50),
      remarks: z.string().max(1000).nullish(),
    })
    .safeParse(req.body);
  if (!b.success) throw ApiError.badRequest("The GPS location and the photo of the holding are needed.");
  if (!b.data.holdingNo && !b.data.migRecordId) throw ApiError.badRequest("Choose the holding.");
  res.status(201).json(await createCapture(req.admin!, b.data));
});

/** GET /admin/survey-captures/surveyor-counts - the surveyor's red buttons (old MIG holdings to survey). */
export const getSurveyorCounts = asyncHandler(async (req: Request, res: Response) => {
  res.json(await surveyorPendingCounts(req.admin!));
});

// ---- counter operator

const TABS = ["to_enter", "sent_back", "entered"] as const;

/** GET /operator/survey-captures?tab= */
export const getOperatorCaptures = asyncHandler(async (req: Request, res: Response) => {
  const tab = TABS.includes(req.query.tab as (typeof TABS)[number]) ? (req.query.tab as (typeof TABS)[number]) : "to_enter";
  res.json({ captures: await listForOperator(tab), counts: await operatorCounts() });
});

/** GET /operator/survey-captures/counts */
export const getOperatorCaptureCounts = asyncHandler(async (_req: Request, res: Response) => {
  res.json(await operatorCounts());
});

/** GET /operator/survey-captures/:id */
export const getOperatorCapture = asyncHandler(async (req: Request, res: Response) => {
  res.json(await getCapture(idOf(req.params.id)));
});

/** GET /operator/survey-captures/:id/photo */
export const getOperatorCapturePhoto = asyncHandler(async (req: Request, res: Response) => {
  res.setHeader("Cache-Control", "private, max-age=3600");
  res.sendFile(await capturePhotoFile(idOf(req.params.id)));
});

const entrySchema = z.object({
  notes: z.string().trim().min(3, "Write a line about the survey (remarks).").max(2000),
  proposedData: propertySaveSchema,
  surveyFormPdfBase64Data: z.string().min(1).max(14_000_000).nullish(),
  surveyFormPdfMimeType: z.string().max(50).nullish(),
});

/** POST /operator/survey-captures/:id/enter - the full details + the surveyor's filled form (PDF) -> Tax Daroga. */
export const postOperatorEnter = asyncHandler(async (req: Request, res: Response) => {
  const b = entrySchema.safeParse(req.body);
  if (!b.success) throw ApiError.badRequest(describeInputError(b.error, "Invalid input"), b.error.flatten().fieldErrors);
  if (!b.data.surveyFormPdfBase64Data) throw ApiError.badRequest("Upload the survey form filled by the surveyor (PDF).");
  const op = req.operator!;
  res.status(201).json(
    await operatorEnter({ username: op.username, displayName: op.displayName }, idOf(req.params.id), b.data.notes, b.data.proposedData, {
      base64: b.data.surveyFormPdfBase64Data,
      mime: b.data.surveyFormPdfMimeType || "application/pdf",
    }),
  );
});

/** POST /operator/survey-captures/:id/resubmit - an entry sent back, corrected (a new PDF optional). */
export const postOperatorResubmit = asyncHandler(async (req: Request, res: Response) => {
  const b = entrySchema.safeParse(req.body);
  if (!b.success) throw ApiError.badRequest(describeInputError(b.error, "Invalid input"), b.error.flatten().fieldErrors);
  const op = req.operator!;
  res.json(
    await operatorResubmit(
      { username: op.username, displayName: op.displayName },
      idOf(req.params.id),
      b.data.notes,
      b.data.proposedData,
      b.data.surveyFormPdfBase64Data
        ? { base64: b.data.surveyFormPdfBase64Data, mime: b.data.surveyFormPdfMimeType || "application/pdf" }
        : null,
    ),
  );
});

// ---- holding notes

/** GET /properties/:holdingNo/notes - any official or operator. */
export const getHoldingNotes = asyncHandler(async (req: Request, res: Response) => {
  const p = z.object({ holdingNo: holdingNoSchema }).safeParse(req.params);
  if (!p.success) throw ApiError.badRequest("Invalid holding number");
  res.json({ notes: await listHoldingNotes(p.data.holdingNo) });
});

/** POST /properties/:holdingNo/notes { comments, pdfBase64Data?, pdfName?, receiptNo? } - counter operator / agency operator. */
export const postHoldingNote = asyncHandler(async (req: Request, res: Response) => {
  const p = z.object({ holdingNo: holdingNoSchema }).safeParse(req.params);
  if (!p.success) throw ApiError.badRequest("Invalid holding number");
  const b = z
    .object({
      comments: z.string().max(4000),
      pdfBase64Data: z.string().max(4_000_000).nullish(),
      pdfName: z.string().max(255).nullish(),
      receiptNo: z.string().max(32).nullish(),
    })
    .safeParse(req.body);
  if (!b.success) throw ApiError.badRequest("Write the comments.");
  const by = req.operator
    ? { username: req.operator.username, name: req.operator.displayName, role: "operator" as const }
    : req.admin?.role === "agency_operator"
      ? { username: req.admin.username, name: req.admin.displayName, role: "agency_operator" as const }
      : null;
  if (!by) throw new ApiError(403, "Only the counter operator or the agency operator adds holding notes.");
  res.status(201).json(await addHoldingNote(p.data.holdingNo, by, b.data));
});

/** GET /properties/:holdingNo/notes/:id/pdf */
export const getHoldingNotePdf = asyncHandler(async (req: Request, res: Response) => {
  const p = z.object({ holdingNo: holdingNoSchema }).safeParse(req.params);
  if (!p.success) throw ApiError.badRequest("Invalid holding number");
  const f = await holdingNotePdf(p.data.holdingNo, idOf(req.params.id));
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `inline; filename="${f.name.replace(/[^A-Za-z0-9._ -]/g, "_")}"`);
  res.sendFile(f.full);
});
