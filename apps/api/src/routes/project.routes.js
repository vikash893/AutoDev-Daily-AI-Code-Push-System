import { Router } from "express";
import { authenticate } from "../middleware/auth.middleware.js";
import { validate } from "../middleware/validate.middleware.js";
import { projectCreateSchema, projectUpdateSchema } from "../validators/schemas.js";
import { asyncHandler } from "../utils/async-handler.js";
import {
  createProject,
  deleteProject,
  getProject,
  listProjects,
  updateProject,
} from "../controllers/project.controller.js";

export const projectRoutes = Router();
projectRoutes.use(authenticate);
projectRoutes.post("/", validate(projectCreateSchema), asyncHandler(createProject));
projectRoutes.get("/", asyncHandler(listProjects));
projectRoutes.get("/:id", asyncHandler(getProject));
projectRoutes.patch("/:id", validate(projectUpdateSchema), asyncHandler(updateProject));
projectRoutes.delete("/:id", asyncHandler(deleteProject));
