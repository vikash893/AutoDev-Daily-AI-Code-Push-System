import { Router } from "express";
import {
  approveExecutionDelivery,
  cancelTask,
  createTask,
  getTaskDetails,
  listTasks,
  retrySingleExecution,
  retryTask,
  streamExecutionLogs,
} from "../controllers/tasks.controller.js";
import { requireAuth } from "../middleware/auth.middleware.js";

const router = Router();
router.use(requireAuth);

router.get("/", listTasks);
router.post("/", createTask);
router.get("/:id", getTaskDetails);
router.post("/:id/retry", retryTask);
router.post("/:id/cancel", cancelTask);
router.post("/executions/:executionId/approve", approveExecutionDelivery);
router.post("/executions/:executionId/retry", retrySingleExecution);
router.get("/executions/:executionId/stream", streamExecutionLogs);

export default router;
