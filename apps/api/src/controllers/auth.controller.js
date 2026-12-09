import { loginUser, publicUser, registerUser } from "../services/auth.service.js";

export async function register(request, response) {
  response.status(201).json(await registerUser(request.validated));
}

export async function login(request, response) {
  response.json(await loginUser(request.validated));
}

export function me(request, response) {
  response.json({ user: publicUser(request.user) });
}
