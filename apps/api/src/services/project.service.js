import { Project } from "../models/Project.js";
import { HttpError } from "../utils/http-error.js";

export async function ownedProject(projectId, userId, options = {}) {
  let query = Project.findOne({ _id: projectId, ownerId: userId });
  if (options.includeToken) query = query.select("+encryptedGithubToken");
  const project = await query;
  if (!project) throw new HttpError(404, "Project not found");
  return project;
}
