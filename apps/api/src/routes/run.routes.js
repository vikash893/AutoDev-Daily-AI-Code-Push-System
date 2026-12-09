import { Router } from "express";
import { authenticate } from "../middleware/auth.middleware.js";
import { validate } from "../middleware/validate.middleware.js";
import { runCreateSchema } from "../validators/schemas.js";
import { asyncHandler } from "../utils/async-handler.js";
import {
  cancelRunRequest,
  createProjectRun,
  getRun,
  listProjectRuns,
  listUserRuns,
  streamRun,
} from "../controllers/run.controller.js";

export const runRoutes = Router();
runRoutes.get("/runs", authenticate, asyncHandler(listUserRuns));
runRoutes.post("/projects/:id/runs", authenticate, validate(runCreateSchema), asyncHandler(createProjectRun));
runRoutes.get("/projects/:id/runs", authenticate, asyncHandler(listProjectRuns));
runRoutes.get("/runs/:runId", authenticate, asyncHandler(getRun));
runRoutes.post("/runs/:runId/cancel", authenticate, asyncHandler(cancelRunRequest));
runRoutes.get("/runs/:runId/stream", authenticate, asyncHandler(streamRun));
