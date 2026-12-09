import { User } from "../models/User.js";
import { loginUser, publicUser, registerUser } from "../services/auth.service.js";
import { encryptToken } from "../utils/tokens.js";

export async function register(request, response) {
  response.status(201).json(await registerUser(request.validated));
}

export async function login(request, response) {
  response.json(await loginUser(request.validated));
}

export async function me(request, response) {
  const fullUser = await User.findById(request.user.id).select("+encryptedGithubToken +encryptedAiApiKey");
  response.json({
    user: {
      ...publicUser(request.user),
      githubConnected: Boolean(fullUser?.encryptedGithubToken),
      githubLogin: fullUser?.githubLogin || "",
      aiKeyConfigured: Boolean(
        fullUser?.encryptedAiApiKey ||
          process.env.GOOGLE_AI_API_KEY ||
          process.env.GEMINI_API_KEY,
      ),
    },
  });
}

export async function saveAiKey(request, response) {
  const { apiKey } = request.validated;
  const user = await User.findById(request.user.id).select("+encryptedAiApiKey");
  if (!user) {
    return response.status(404).json({ error: "User not found" });
  }
  user.encryptedAiApiKey = apiKey ? encryptToken(apiKey) : "";
  await user.save();
  return response.json({
    aiKeyConfigured: Boolean(
      user.encryptedAiApiKey ||
        process.env.GOOGLE_AI_API_KEY ||
        process.env.GEMINI_API_KEY,
    ),
  });
}
