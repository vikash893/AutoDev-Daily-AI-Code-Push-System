import { Notification } from "../models/Notification.js";
import { HttpError } from "../utils/http-error.js";

export async function listNotifications(request, response) {
  const notifications = await Notification.find({ userId: request.user.id })
    .sort({ createdAt: -1 })
    .limit(50)
    .lean();
  const unreadCount = notifications.filter((n) => !n.read).length;
  response.json({ notifications, unreadCount });
}

export async function markNotificationRead(request, response) {
  const notification = await Notification.findOneAndUpdate(
    { _id: request.params.id, userId: request.user.id },
    { read: true },
    { new: true },
  );
  if (!notification) {
    throw new HttpError(404, "Notification not found");
  }
  response.json({ notification });
}

export async function markAllNotificationsRead(request, response) {
  await Notification.updateMany({ userId: request.user.id, read: false }, { read: true });
  response.json({ ok: true });
}
