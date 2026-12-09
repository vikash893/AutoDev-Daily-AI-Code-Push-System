import { Router } from "express";
import {
  createInternalRun,
  createInternalRunLog,
  generateInternalPatch,
  getInternalKillSwitch,
  getInternalProjectTasks,
  getInternalRun,
  getScheduledProjects,
  updateInternalRun,
  updateInternalTask,
} from "../controllers/internal.controller.js";
import { authenticateInternal } from "../middleware/internal.middleware.js";
import { asyncHandler } from "../utils/async-handler.js";

export const internalRoutes = Router();

// Attach authenticateInternal per exact route method+path so unimplemented methods
// (such as GET /api/v1/internal/ai/generate-patch) cleanly return 404.
internalRoutes.post("/ai/generate-patch", authenticateInternal, asyncHandler(generateInternalPatch));
internalRoutes.get("/runs/:runId", authenticateInternal, asyncHandler(getInternalRun));
internalRoutes.patch("/runs/:runId", authenticateInternal, asyncHandler(updateInternalRun));
internalRoutes.post("/runs/:runId/logs", authenticateInternal, asyncHandler(createInternalRunLog));
internalRoutes.post("/runs", authenticateInternal, asyncHandler(createInternalRun));
internalRoutes.patch("/tasks/:taskId", authenticateInternal, asyncHandler(updateInternalTask));
internalRoutes.get("/projects/:projectId/tasks", authenticateInternal, asyncHandler(getInternalProjectTasks));
internalRoutes.get("/kill-switch", authenticateInternal, asyncHandler(getInternalKillSwitch));
internalRoutes.get("/scheduler/projects", authenticateInternal, asyncHandler(getScheduledProjects));
