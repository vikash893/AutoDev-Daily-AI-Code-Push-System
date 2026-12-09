import { Router } from "express";
import {
  cancelSchedule,
  createSchedule,
  getScheduleDetails,
  listSchedules,
  pauseSchedule,
  resumeSchedule,
  triggerScheduleNow,
} from "../controllers/schedules.controller.js";
import { requireAuth } from "../middleware/auth.middleware.js";

const router = Router();
router.use(requireAuth);

router.get("/", listSchedules);
router.post("/", createSchedule);
router.get("/:id", getScheduleDetails);
router.post("/:id/pause", pauseSchedule);
router.post("/:id/resume", resumeSchedule);
router.post("/:id/cancel", cancelSchedule);
router.post("/:id/trigger", triggerScheduleNow);

export default router;
