import { Router } from "express";
import { authenticate, requireRole } from "../middleware/auth.middleware.js";
import { validate } from "../middleware/validate.middleware.js";
import { adminLimitsSchema, killSwitchSchema } from "../validators/schemas.js";
import { asyncHandler } from "../utils/async-handler.js";
import {
  limits,
  listAllProjects,
  setKillSwitch,
  stats,
  updateAdminProject,
  updateLimits,
} from "../controllers/admin.controller.js";

export const adminRoutes = Router();
adminRoutes.use(authenticate, requireRole("admin"));
adminRoutes.get("/stats", asyncHandler(stats));
adminRoutes.get("/limits", asyncHandler(limits));
adminRoutes.patch("/limits", validate(adminLimitsSchema), asyncHandler(updateLimits));
adminRoutes.post("/kill-switch", validate(killSwitchSchema), asyncHandler(setKillSwitch));
adminRoutes.get("/projects", asyncHandler(listAllProjects));
adminRoutes.patch("/projects/:id", asyncHandler(updateAdminProject));
