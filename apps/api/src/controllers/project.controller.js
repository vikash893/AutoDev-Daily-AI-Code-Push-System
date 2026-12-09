import { AdminConfig } from "../models/AdminConfig.js";
import { Project } from "../models/Project.js";
import { Run } from "../models/Run.js";
import { Task } from "../models/Task.js";
import { Lock } from "../models/Lock.js";
import { RunLog } from "../models/RunLog.js";
import { User } from "../models/User.js";
import { accessibleProject, ownedProject } from "../services/project.service.js";
import {
  getUserGithubToken,
  syncProjectPullRequests,
  validateRepository,
} from "../services/github.service.js";
import { decryptToken, encryptToken } from "../utils/tokens.js";
import { HttpError } from "../utils/http-error.js";

export async function createProject(request, response) {
  const config = await AdminConfig.findOne({ key: "global" }).lean();
  const count = await Project.countDocuments({ ownerId: request.user.id });
  if (count >= (config?.maxProjectsPerUser || 25)) throw new HttpError(429, "Project limit reached");
  const input = request.validated;
  const { token, defaultBranch } = await validateRepository(
    request.user.id, input.repoOwner, input.repoName, input.githubToken,
  );
  const fields = { ...input };
  delete fields.githubToken;
  const project = await Project.create({
    ...fields,
    baseBranch: input.baseBranch || defaultBranch,
    ownerId: request.user.id,
    encryptedGithubToken: encryptToken(token),
  });
  response.status(201).json({ project });
}

export async function listProjects(request, response) {
  const filter =
    request.user.role === "admin" && request.query.scope === "all"
      ? {}
      : { $or: [{ ownerId: request.user.id }, { reviewers: request.user.id }] };
  const projects = await Project.find(filter)
    .populate("reviewers", "name email")
    .sort({ createdAt: -1 });
  response.json({ projects });
}

export async function getProject(request, response) {
  const { project, accessRole } = await accessibleProject(request.params.id, request.user);
  await project.populate("reviewers", "name email");
  response.json({ project, accessRole });
}

export async function pauseProject(request, response) {
  const project =
    request.user.role === "admin"
      ? (await accessibleProject(request.params.id, request.user)).project
      : await ownedProject(request.params.id, request.user.id);
  project.isActive = false;
  await project.save();
  response.json({ project });
}

export async function resumeProject(request, response) {
  const project =
    request.user.role === "admin"
      ? (await accessibleProject(request.params.id, request.user)).project
      : await ownedProject(request.params.id, request.user.id);
  project.isActive = true;
  await project.save();
  response.json({ project });
}

export async function inviteReviewer(request, response) {
  const project = await ownedProject(request.params.id, request.user.id);
  const email = request.validated.email.toLowerCase();
  const reviewer = await User.findOne({ email });
  if (!reviewer) {
    throw new HttpError(404, "No AutoDev user found with that email");
  }
  if (String(reviewer._id) === String(project.ownerId)) {
    throw new HttpError(400, "Project owner already has full access");
  }
  const already = (project.reviewers || []).some((id) => String(id) === String(reviewer._id));
  if (!already) {
    project.reviewers = [...(project.reviewers || []), reviewer._id];
    await project.save();
  }
  await project.populate("reviewers", "name email");
  response.json({
    project,
    reviewer: { id: String(reviewer._id), name: reviewer.name, email: reviewer.email },
  });
}

export async function syncPrs(request, response) {
  const { project } = await accessibleProject(request.params.id, request.user, {
    includeToken: true,
  });
  const result = await syncProjectPullRequests(project);
  response.json(result);
}

export async function updateProject(request, response) {
  const project = await ownedProject(request.params.id, request.user.id, { includeToken: true });
  const updates = request.validated;
  const repoOwner = updates.repoOwner || project.repoOwner;
  const repoName = updates.repoName || project.repoName;
  if (repoOwner !== project.repoOwner || repoName !== project.repoName) {
    const token = project.encryptedGithubToken
      ? decryptToken(project.encryptedGithubToken)
      : await getUserGithubToken(request.user.id);
    await validateRepository(request.user.id, repoOwner, repoName, token);
  }
  if (updates.repoOwner) updates.repoOwner = updates.repoOwner.trim();
  if (updates.repoName) updates.repoName = updates.repoName.trim();
  Object.assign(project, updates);
  await project.save();
  response.json({ project });
}

export async function deleteProject(request, response) {
  const project = await ownedProject(request.params.id, request.user.id);
  if (await Run.exists({ projectId: project.id, status: { $in: ["queued", "running"] } })) {
    throw new HttpError(409, "Cannot delete a project with an active run");
  }
  const runs = await Run.find({ projectId: project.id }).select("_id").lean();
  const runIds = runs.map(({ _id }) => _id);
  await Promise.all([
    Task.deleteMany({ projectId: project.id }),
    Lock.deleteMany({ projectId: project.id }),
    RunLog.deleteMany({ runId: { $in: runIds } }),
    Run.deleteMany({ projectId: project.id }),
  ]);
  await Project.deleteOne({ _id: project.id, ownerId: request.user.id });
  response.status(204).end();
}
