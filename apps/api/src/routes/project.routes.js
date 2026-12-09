import { Router } from "express";
import { authenticate } from "../middleware/auth.middleware.js";
import { validate } from "../middleware/validate.middleware.js";
import {
  projectCreateSchema,
  projectUpdateSchema,
  reviewerInviteSchema,
} from "../validators/schemas.js";
import { asyncHandler } from "../utils/async-handler.js";
import {
  createProject,
  deleteProject,
  getProject,
  inviteReviewer,
  listProjects,
  pauseProject,
  resumeProject,
  syncPrs,
  updateProject,
} from "../controllers/project.controller.js";

export const projectRoutes = Router();
projectRoutes.use(authenticate);
projectRoutes.post("/", validate(projectCreateSchema), asyncHandler(createProject));
projectRoutes.get("/", asyncHandler(listProjects));
projectRoutes.get("/:id", asyncHandler(getProject));
projectRoutes.patch("/:id", validate(projectUpdateSchema), asyncHandler(updateProject));
projectRoutes.post("/:id/pause", asyncHandler(pauseProject));
projectRoutes.post("/:id/resume", asyncHandler(resumeProject));
projectRoutes.post("/:id/reviewers", validate(reviewerInviteSchema), asyncHandler(inviteReviewer));
projectRoutes.post("/:id/sync-prs", asyncHandler(syncPrs));
projectRoutes.delete("/:id", asyncHandler(deleteProject));
