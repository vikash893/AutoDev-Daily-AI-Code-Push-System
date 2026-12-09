import { Router } from "express";
import { authenticate } from "../middleware/auth.middleware.js";
import { asyncHandler } from "../utils/async-handler.js";
import {
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
} from "../controllers/notification.controller.js";

export const notificationRoutes = Router();

notificationRoutes.use(authenticate);
notificationRoutes.get("/", asyncHandler(listNotifications));
notificationRoutes.post("/read-all", asyncHandler(markAllNotificationsRead));
notificationRoutes.patch("/:id/read", asyncHandler(markNotificationRead));
