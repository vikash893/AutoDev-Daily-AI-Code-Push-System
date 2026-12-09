import { Router } from "express";
import {
  adminCancelExecution,
  adminToggleRepositoryActive,
  getAdminOverview,
  toggleGlobalKillSwitch,
  updateAdminLimits,
} from "../controllers/admin.controller.js";
import { requireAdmin, requireAuth } from "../middleware/auth.middleware.js";

const router = Router();
router.use(requireAuth, requireAdmin);

router.get("/overview", getAdminOverview);
router.patch("/limits", updateAdminLimits);
router.post("/kill-switch", toggleGlobalKillSwitch);
router.post("/repositories/:id/toggle-active", adminToggleRepositoryActive);
router.post("/executions/:id/cancel", adminCancelExecution);

export default router;
