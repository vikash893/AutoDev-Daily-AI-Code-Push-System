import jwt from "jsonwebtoken";
import { getEnv } from "../config/env.js";

export function signAuthToken(user) {
  const { jwtSecret, jwtExpiresIn } = getEnv();
  return jwt.sign(
    {
      sub: String(user._id || user.id),
      email: user.email,
      role: user.role || "developer",
    },
    jwtSecret,
    { expiresIn: jwtExpiresIn },
  );
}

export function verifyAuthToken(token) {
  const { jwtSecret } = getEnv();
  return jwt.verify(token, jwtSecret);
}
