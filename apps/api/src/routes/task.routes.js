import { Router } from "express";
import { authenticate } from "../middleware/auth.middleware.js";
import { validate } from "../middleware/validate.middleware.js";
import {
  taskCreateSchema,
  taskGenerationSchema,
  taskUpdateSchema,
  tasksImportSchema,
} from "../validators/schemas.js";
import { asyncHandler } from "../utils/async-handler.js";
import {
  createProjectTask,
  deleteProjectTask,
  exportTasks,
  generateProjectTasks,
  importProjectTasks,
  listTasks,
  syncProjectTasks,
  updateProjectTask,
} from "../controllers/task.controller.js";

export const taskRoutes = Router();
taskRoutes.use(authenticate);
taskRoutes.get("/:id/tasks/export", asyncHandler(exportTasks));
taskRoutes.post("/:id/tasks/import", validate(tasksImportSchema), asyncHandler(importProjectTasks));
taskRoutes.post("/:id/tasks/generate", validate(taskGenerationSchema), asyncHandler(generateProjectTasks));
taskRoutes.post("/:id/tasks/sync", asyncHandler(syncProjectTasks));
taskRoutes.get("/:id/tasks", asyncHandler(listTasks));
taskRoutes.put("/:id/tasks", validate(tasksImportSchema), asyncHandler(importProjectTasks));
taskRoutes.post("/:id/tasks", validate(taskCreateSchema), asyncHandler(createProjectTask));
taskRoutes.patch("/:id/tasks/:taskId", validate(taskUpdateSchema), asyncHandler(updateProjectTask));
taskRoutes.delete("/:id/tasks/:taskId", asyncHandler(deleteProjectTask));
