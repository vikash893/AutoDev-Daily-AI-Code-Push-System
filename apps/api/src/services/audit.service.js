import { ActivityLog, Notification, User } from "../models/index.js";

const PREFERENCE_MAP = {
  task_completed: "taskCompleted",
  task_failed: "taskFailed",
  review_ready: "reviewReady",
  schedule_triggered: "scheduleTriggered",
  delivery_succeeded: "deliverySucceeded",
};

export async function logActivity({
  userId,
  action,
  category = "task",
  entityType = "",
  entityId = "",
  description,
  metadata = {},
  ipAddress = "",
}) {
  try {
    return await ActivityLog.create({
      userId,
      action,
      category,
      entityType,
      entityId: String(entityId || ""),
      description,
      metadata,
      ipAddress,
    });
  } catch (error) {
    console.error("[AuditLog] Failed to persist activity log:", error.message);
    return null;
  }
}

export async function createNotification({
  userId,
  type = "info",
  title,
  message,
  link = "",
  metadata = {},
}) {
  try {
    const prefKey = PREFERENCE_MAP[type];
    if (prefKey) {
      const user = await User.findById(userId)
        .select("notificationPreferences")
        .lean();
      if (user?.notificationPreferences?.[prefKey] === false) {
        return null;
      }
    }
    return await Notification.create({
      userId,
      type,
      title,
      message,
      link,
      metadata,
    });
  } catch (error) {
    console.error("[Notification] Failed to create notification:", error.message);
    return null;
  }
}
