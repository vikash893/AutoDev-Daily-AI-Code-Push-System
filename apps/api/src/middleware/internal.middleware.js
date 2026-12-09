import { timingSafeEqual } from "node:crypto";
import { HttpError } from "../utils/http-error.js";

function matchesSecret(provided, expected) {
  if (!provided || !expected) return false;
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Authenticates worker-to-API internal requests using either
 * `x-internal-secret` or `Authorization: Bearer <token>`.
 */
export function authenticateInternal(request, _response, next) {
  const expected = process.env.INTERNAL_API_SECRET || process.env.WORKER_SERVICE_TOKEN || "";
  if (!expected) {
    next(new HttpError(503, "Internal worker authentication is not configured"));
    return;
  }

  const headerSecret = request.get("x-internal-secret") || "";
  const authHeader = request.get("authorization") || "";
  const bearerToken = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  const provided = headerSecret || bearerToken;

  if (!matchesSecret(provided, expected)) {
    next(new HttpError(401, "Invalid internal service credentials"));
    return;
  }

  next();
}
