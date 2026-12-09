import jwt from "jsonwebtoken";
import { User } from "../models/User.js";
import { HttpError } from "../utils/http-error.js";

export async function authenticate(request, _response, next) {
  try {
    const [scheme, token] = (request.get("authorization") || "").split(" ");
    if (scheme !== "Bearer" || !token) throw new HttpError(401, "Authentication required");
    const payload = jwt.verify(token, process.env.JWT_SECRET);
    const user = await User.findById(payload.sub).select("name email role");
    if (!user) throw new HttpError(401, "Invalid authentication token");
    request.user = user;
    next();
  } catch (error) {
    next(error instanceof HttpError ? error : new HttpError(401, "Invalid or expired authentication token"));
  }
}

export function requireRole(...roles) {
  return (request, _response, next) => {
    if (!request.user || !roles.includes(request.user.role)) {
      next(new HttpError(403, "Insufficient permissions"));
      return;
    }
    next();
  };
}
