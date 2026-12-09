import { Project } from "../models/Project.js";
import { connectGithub, listBranches, listRepositories } from "../services/github.service.js";
import { HttpError } from "../utils/http-error.js";

export async function connect(request, response) {
  const { token, projectId } = request.validated;
  response.json({ github: await connectGithub(request.user.id, token, projectId) });
}

export async function repositories(request, response) {
  response.json({ repos: await listRepositories(request.user.id) });
}

export async function branches(request, response) {
  const { owner, repo } = request.params;
  const project = await Project.findOne({
    ownerId: request.user.id,
    repoOwner: { $regex: `^${escapeRegex(owner)}$`, $options: "i" },
    repoName: { $regex: `^${escapeRegex(repo)}$`, $options: "i" },
  }).select("+encryptedGithubToken");
  if (!project) throw new HttpError(404, "Project not found");
  response.json({ branches: await listBranches(project, owner, repo) });
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
