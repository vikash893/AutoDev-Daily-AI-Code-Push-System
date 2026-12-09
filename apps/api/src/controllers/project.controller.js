import { AdminConfig } from "../models/AdminConfig.js";
import { Project } from "../models/Project.js";
import { Run } from "../models/Run.js";
import { Task } from "../models/Task.js";
import { Lock } from "../models/Lock.js";
import { RunLog } from "../models/RunLog.js";
import { ownedProject } from "../services/project.service.js";
import { getUserGithubToken, validateRepository } from "../services/github.service.js";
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
  const projects = await Project.find({ ownerId: request.user.id }).sort({ createdAt: -1 });
  response.json({ projects });
}

export async function getProject(request, response) {
  response.json({ project: await ownedProject(request.params.id, request.user.id) });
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
