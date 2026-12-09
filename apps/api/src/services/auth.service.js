import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { User } from "../models/User.js";
import { HttpError } from "../utils/http-error.js";

function tokenFor(user) {
  return jwt.sign({ sub: user.id, role: user.role }, process.env.JWT_SECRET, {
    expiresIn: process.env.JWT_EXPIRES_IN || "1d",
  });
}

export async function registerUser({ name, email, password }) {
  const normalizedEmail = email.toLowerCase();
  const existing = await User.exists({ email: normalizedEmail });
  if (existing) throw new HttpError(409, "An account with this email already exists");
  const passwordHash = await bcrypt.hash(password, 12);
  const admins = (process.env.ADMIN_EMAILS || "").split(",").map((value) => value.trim().toLowerCase());
  const role = admins.includes(normalizedEmail) ? "admin" : "user";
  const user = await User.create({ name, email: normalizedEmail, passwordHash, role });
  return { token: tokenFor(user), user: publicUser(user) };
}

export async function loginUser({ email, password }) {
  const user = await User.findOne({ email: email.toLowerCase() }).select("+passwordHash");
  if (!user || !(await bcrypt.compare(password, user.passwordHash))) {
    throw new HttpError(401, "Invalid email or password");
  }
  return { token: tokenFor(user), user: publicUser(user) };
}

export function publicUser(user) {
  return { id: user.id, name: user.name, email: user.email, role: user.role, createdAt: user.createdAt };
}
