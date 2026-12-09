import { Types } from "mongoose";
import { Project } from "../models/Project.js";
import { HttpError } from "../utils/http-error.js";

export async function ownedProject(projectId, userId, options = {}) {
  if (!Types.ObjectId.isValid(projectId)) throw new HttpError(400, "Invalid project ID");
  let query = Project.findOne({ _id: projectId, ownerId: userId });
  if (options.includeToken) query = query.select("+encryptedGithubToken");
  const project = await query;
  if (!project) throw new HttpError(404, "Project not found");
  return project;
}

/**
 * Resolves a project if the user is its owner, an invited reviewer, or an admin.
 */
export async function accessibleProject(projectId, user, options = {}) {
  if (!Types.ObjectId.isValid(projectId)) throw new HttpError(400, "Invalid project ID");
  let query = Project.findById(projectId);
  if (options.includeToken) query = query.select("+encryptedGithubToken");
  const project = await query;
  if (!project) throw new HttpError(404, "Project not found");

  const userId = String(user.id || user._id);
  if (String(project.ownerId) === userId) {
    return { project, accessRole: "owner" };
  }
  if (Array.isArray(project.reviewers) && project.reviewers.some((id) => String(id) === userId)) {
    return { project, accessRole: "reviewer" };
  }
  if (user.role === "admin") {
    return { project, accessRole: "admin" };
  }
  throw new HttpError(404, "Project not found");
}
