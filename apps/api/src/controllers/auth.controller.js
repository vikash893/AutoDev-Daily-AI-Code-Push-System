import { User } from "../models/User.js";
import { loginUser, publicUser, registerUser } from "../services/auth.service.js";

export async function register(request, response) {
  response.status(201).json(await registerUser(request.validated));
}

export async function login(request, response) {
  response.json(await loginUser(request.validated));
}

export async function me(request, response) {
  const fullUser = await User.findById(request.user.id).select("+encryptedGithubToken");
  response.json({
    user: {
      ...publicUser(request.user),
      githubConnected: Boolean(fullUser?.encryptedGithubToken),
    },
  });
}
