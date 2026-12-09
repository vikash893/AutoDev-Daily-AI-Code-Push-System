import { Router } from "express";
import {
  appendWorkerRunLog,
  claimProjectTask,
  generateWorkerPatch,
  getActiveProjects,
  getEligibleTasks,
  updateWorkerRun,
} from "../controllers/internalWorker.controller.js";
import { requireWorkerToken } from "../middleware/auth.middleware.js";

export const internalWorkerRouter = Router();
internalWorkerRouter.use(requireWorkerToken);
internalWorkerRouter.get("/projects/active", getActiveProjects);
internalWorkerRouter.get("/projects/:projectId/tasks/eligible", getEligibleTasks);
internalWorkerRouter.post(
  "/projects/:projectId/tasks/:taskId/claim",
  claimProjectTask,
);
internalWorkerRouter.patch("/runs/:runId", updateWorkerRun);
internalWorkerRouter.post("/runs/:runId/logs", appendWorkerRunLog);

export const internalAiRouter = Router();
internalAiRouter.use(requireWorkerToken);
internalAiRouter.post("/generate-patch", generateWorkerPatch);
