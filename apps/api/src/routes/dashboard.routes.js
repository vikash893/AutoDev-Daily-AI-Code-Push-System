import { Router } from "express";
import {
  getDashboardAnalytics,
  getDashboardOverview,
  listActivityLogs,
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  testGeminiConnection,
  unlinkConnectedAccount,
  updateGeminiSettings,
  updatePreferences,
  updateProfile,
} from "../controllers/dashboard.controller.js";
import { requireAuth } from "../middleware/auth.middleware.js";

export const dashboardRouter = Router();
dashboardRouter.use(requireAuth);
dashboardRouter.get("/overview", getDashboardOverview);
dashboardRouter.get("/analytics", getDashboardAnalytics);

export const settingsRouter = Router();
settingsRouter.use(requireAuth);
settingsRouter.patch("/profile", updateProfile);
settingsRouter.put("/gemini", updateGeminiSettings);
settingsRouter.post("/gemini/test", testGeminiConnection);
settingsRouter.patch("/preferences", updatePreferences);
settingsRouter.delete("/accounts/:accountId", unlinkConnectedAccount);

export const notificationsRouter = Router();
notificationsRouter.use(requireAuth);
notificationsRouter.get("/", listNotifications);
notificationsRouter.patch("/read-all", markAllNotificationsRead);
notificationsRouter.patch("/:id/read", markNotificationRead);

export const activityRouter = Router();
activityRouter.use(requireAuth);
activityRouter.get("/", listActivityLogs);
