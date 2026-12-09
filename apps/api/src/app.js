import cors from "cors";
import express from "express";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import { authRoutes } from "./routes/auth.routes.js";
import { githubRoutes } from "./routes/github.routes.js";
import { projectRoutes } from "./routes/project.routes.js";
import { taskRoutes } from "./routes/task.routes.js";
import { runRoutes } from "./routes/run.routes.js";
import { adminRoutes } from "./routes/admin.routes.js";
import { internalRoutes } from "./routes/internal.routes.js";
import { webhookRoutes } from "./routes/webhook.routes.js";
import { notificationRoutes } from "./routes/notification.routes.js";
import { errorHandler, notFound } from "./middleware/error.middleware.js";

const app = express();
const allowedOrigins = (process.env.CORS_ORIGINS || "http://localhost:5173")
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);

app.use(helmet());
app.use(cors({
  origin(origin, callback) {
    if (!origin || allowedOrigins.includes(origin)) {
      callback(null, true);
      return;
    }
    const error = new Error("Origin is not allowed by CORS");
    error.status = 403;
    callback(error);
  },
}));
app.use(rateLimit({
  windowMs: Number(process.env.RATE_LIMIT_WINDOW_MS || 900000),
  limit: Number(process.env.RATE_LIMIT_MAX || 200),
  standardHeaders: "draft-7",
  legacyHeaders: false,
}));
app.use("/api/v1/webhooks", webhookRoutes);
app.use(express.json({ limit: "1mb" }));

app.get("/health", (_request, response) => {
  response.json({ status: "ok", service: "api" });
});
app.use("/api/v1/auth", authRoutes);
app.use("/api/v1/github", githubRoutes);
app.use("/api/v1/notifications", notificationRoutes);
app.use("/api/v1/projects", projectRoutes);
app.use("/api/v1/projects", taskRoutes);
app.use("/api/v1", runRoutes);
app.use("/api/v1/admin", adminRoutes);
app.use("/api/v1/internal", internalRoutes);
app.use(notFound);
app.use(errorHandler);

export default app;
