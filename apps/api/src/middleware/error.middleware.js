import mongoose from "mongoose";
import { HttpError } from "../utils/http-error.js";

export function notFound(_request, _response, next) {
  next(new HttpError(404, "Route not found"));
}

export function errorHandler(error, _request, response, _next) {
  const isZodError = error.name === "ZodError";
  const status = isZodError
    ? 400
    : error instanceof HttpError
    ? error.status
    : error instanceof mongoose.Error.ValidationError || error instanceof mongoose.Error.CastError
      ? 400
      : error.code === 11000
        ? 409
        : Number(error.status) || 500;
  const message = status >= 500 ? "Internal server error" : error.message;
  const details = error.details || (isZodError
    ? error.issues.map(({ path, message: issueMessage }) => ({ path: path.join("."), message: issueMessage }))
    : undefined);
  response.status(status).json({ error: { message, ...(details ? { details } : {}) } });
}
