import cors from "cors";
import express from "express";
import helmet from "helmet";
import mongoose from "mongoose";
import { getEnv } from "./config/env.js";
import { getRedisStatus } from "./config/redis.js";
import { errorHandler } from "./middleware/error.middleware.js";
import { apiRateLimiter } from "./middleware/rateLimit.middleware.js";
import authRouter from "./routes/auth.routes.js";
import adminRouter from "./routes/admin.routes.js";
import {
  activityRouter,
  dashboardRouter,
  notificationsRouter,
  settingsRouter,
} from "./routes/dashboard.routes.js";
import { githubRouter, repositoriesRouter } from "./routes/github.routes.js";
import {
  internalAiRouter,
  internalWorkerRouter,
} from "./routes/internal.routes.js";
import schedulesRouter from "./routes/schedules.routes.js";
import tasksRouter from "./routes/tasks.routes.js";
import webhookRouter from "./routes/webhook.routes.js";
import { getAiPoolStats } from "./services/aiClient.service.js";

const app = express();
const env = getEnv();
const INSTANCE_ID = `api-${process.pid}`;

// Respect reverse-proxy / load-balancer forwarded headers
app.set("trust proxy", 1);

app.use((_req, res, next) => {
  res.setHeader("X-Instance-Id", INSTANCE_ID);
  next();
});

const extraCorsOrigins = String(process.env.CORS_ORIGINS || "")
  .split(",")
  .map((o) => o.trim())
  .filter(Boolean);

app.use(helmet());
app.use(
  cors({
    origin: [
      env.frontendUrl,
      "http://localhost:5173",
      "http://127.0.0.1:5173",
      ...extraCorsOrigins,
    ],
    credentials: true,
  }),
);
app.use(
  express.json({
    limit: "4mb",
    verify: (req, _res, buf) => {
      req.rawBody = buf;
    },
  }),
);

app.get("/health", (_request, response) => {
  const dbReady = mongoose.connection.readyState === 1;
  response.json({
    status: "ok",
    service: "api",
    instanceId: INSTANCE_ID,
    pid: process.pid,
    uptimeSec: Math.round(process.uptime()),
    database: dbReady ? "connected" : "disconnected",
    redis: getRedisStatus(),
    aiPool: getAiPoolStats(),
  });
});

app.get("/ready", (_request, response) => {
  const dbReady = mongoose.connection.readyState === 1;
  const payload = {
    ready: dbReady,
    instanceId: INSTANCE_ID,
    database: dbReady ? "connected" : "disconnected",
    redis: getRedisStatus(),
  };
  return response.status(dbReady ? 200 : 503).json(payload);
});

// Internal execution worker contract routes
app.use("/api/v1/internal/worker", internalWorkerRouter);
app.use("/api/v1/internal/ai", internalAiRouter);

// Public & authenticated application REST routes
app.use("/api/v1", apiRateLimiter);
app.use("/api/v1/auth", authRouter);
app.use("/api/v1/github", githubRouter);
app.use("/api/v1/repositories", repositoriesRouter);
app.use("/api/v1/tasks", tasksRouter);
app.use("/api/v1/schedules", schedulesRouter);
app.use("/api/v1/dashboard", dashboardRouter);
app.use("/api/v1/settings", settingsRouter);
app.use("/api/v1/notifications", notificationsRouter);
app.use("/api/v1/activity", activityRouter);
app.use("/api/v1/admin", adminRouter);
app.use("/api/v1/webhooks", webhookRouter);

app.use((_req, res) => {
  res.status(404).json({
    error: "ROUTE_NOT_FOUND",
    message: "Requested API endpoint does not exist",
  });
});

app.use(errorHandler);

export default app;
