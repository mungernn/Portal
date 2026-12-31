import { Router } from "express";
import { getReceiptsExport } from "../controllers/receiptExport.controller";
import { requireOperator } from "../middleware/requireOperator";
import {
  getOperatorCapture,
  getOperatorCaptureCounts,
  getOperatorCapturePhoto,
  getOperatorCaptures,
  postOperatorEnter,
  postOperatorResubmit,
} from "../controllers/surveyCapture.controller";
import { getMutationApplication, getMutationApplicationDocument } from "../controllers/mutationApplication.controller";

export const operatorRouter = Router();

operatorRouter.get("/receipts/export", requireOperator, getReceiptsExport);

// The online mutation application (and its documents) behind a change request sent back to the operator for correction.
operatorRouter.get("/mutation-applications/:id", requireOperator, getMutationApplication);
operatorRouter.get("/mutation-applications/:id/documents/:docId/file", requireOperator, getMutationApplicationDocument);

// Surveys forwarded by the Tax Surveyor / MIG Surveyor (GPS + photo): the counter operator enters the full details with
// the surveyor's filled form (PDF) -> Tax Daroga -> City Manager -> DMC (migration 234).
operatorRouter.get("/survey-captures", requireOperator, getOperatorCaptures);
operatorRouter.get("/survey-captures/counts", requireOperator, getOperatorCaptureCounts);
operatorRouter.get("/survey-captures/:id", requireOperator, getOperatorCapture);
operatorRouter.get("/survey-captures/:id/photo", requireOperator, getOperatorCapturePhoto);
operatorRouter.post("/survey-captures/:id/enter", requireOperator, postOperatorEnter);
operatorRouter.post("/survey-captures/:id/resubmit", requireOperator, postOperatorResubmit);
