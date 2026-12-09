import { AppError } from "@autodev/shared";
import { redactText } from "../utils/redact.js";

export function errorHandler(error, _req, res, _next) {
  if (error?.name === "ZodError") {
    return res.status(400).json({
      error: "VALIDATION_ERROR",
      message: error.issues?.[0]?.message || "Request validation failed",
      issues: error.issues,
    });
  }

  if (error instanceof AppError) {
    return res.status(error.statusCode).json({
      error: error.code,
      message: error.message,
      details: error.details,
    });
  }

  if (error?.code === 11000) {
    return res.status(409).json({
      error: "DUPLICATE_RESOURCE",
      message: "A record with those unique details already exists",
    });
  }

  const statusCode = error?.statusCode || 500;
  const safeMessage = redactText(
    error?.message || "An unexpected server error occurred",
  );

  if (statusCode >= 500) {
    console.error("[API Error]", safeMessage);
  }

  return res.status(statusCode).json({
    error: error?.code || "INTERNAL_SERVER_ERROR",
    message:
      statusCode >= 500 && process.env.NODE_ENV === "production"
        ? "An unexpected server error occurred"
        : safeMessage,
  });
}
