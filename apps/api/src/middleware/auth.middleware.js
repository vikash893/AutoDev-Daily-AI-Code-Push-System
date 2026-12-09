import { UnauthorizedError } from "@autodev/shared";
import { User } from "../models/index.js";
import { parseCookies, SESSION_COOKIE_NAME } from "../utils/cookies.js";
import { verifyAuthToken } from "../utils/jwt.js";
import { getEnv } from "../config/env.js";

function extractToken(req) {
  const authHeader = req.headers.authorization || "";
  if (authHeader.startsWith("Bearer ")) {
    return authHeader.slice(7).trim();
  }
  const cookies = parseCookies(req.headers.cookie);
  if (cookies[SESSION_COOKIE_NAME]) {
    return cookies[SESSION_COOKIE_NAME];
  }
  return null;
}

export async function requireAuth(req, _res, next) {
  try {
    const token = extractToken(req);
    if (!token) {
      throw new UnauthorizedError("Please sign in to access this resource");
    }
    let decoded;
    try {
      decoded = verifyAuthToken(token);
    } catch {
      throw new UnauthorizedError("Invalid or expired authentication session");
    }
    const user = await User.findById(decoded.sub);
    if (!user) {
      throw new UnauthorizedError("User account no longer exists");
    }
    req.user = user;
    return next();
  } catch (error) {
    return next(error);
  }
}

export async function optionalAuth(req, _res, next) {
  try {
    const token = extractToken(req);
    if (!token) return next();
    const decoded = verifyAuthToken(token);
    const user = await User.findById(decoded.sub);
    if (user) req.user = user;
  } catch {
    // Ignore invalid optional tokens
  }
  return next();
}

export function requireWorkerToken(req, _res, next) {
  const { workerServiceToken } = getEnv();
  const authHeader = req.headers.authorization || "";
  const token = authHeader.startsWith("Bearer ")
    ? authHeader.slice(7).trim()
    : "";
  if (!workerServiceToken || token !== workerServiceToken) {
    return next(new UnauthorizedError("Invalid internal worker service token"));
  }
  return next();
}
