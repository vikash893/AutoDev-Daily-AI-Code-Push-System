import express from "express";
import { Router } from "express";
import { asyncHandler } from "../utils/async-handler.js";
import { githubWebhook } from "../controllers/webhook.controller.js";

export const webhookRoutes = Router();
webhookRoutes.post(
  "/github",
  express.raw({ type: "application/json", limit: "1mb" }),
  asyncHandler(githubWebhook),
);
