import { AdminConfig } from "../models/AdminConfig.js";
import { Task } from "../models/Task.js";
import { User } from "../models/User.js";
import { generateBacklog } from "../services/ai.service.js";
import { syncTasksJsonToRepo } from "../services/github.service.js";
import { accessibleProject, ownedProject } from "../services/project.service.js";
import { createTask, importTasks, updateTask } from "../services/task.service.js";
import { tasksImportSchema, taskIdSchema } from "../validators/schemas.js";
import { decryptToken } from "../utils/tokens.js";
import { HttpError } from "../utils/http-error.js";

export async function listTasks(request, response) {
  await accessibleProject(request.params.id, request.user);
  const priorityRank = { urgent: 3, high: 2, normal: 1, low: 0 };
  const tasks = await Task.find({ projectId: request.params.id }).sort({ createdAt: 1 });
  tasks.sort((left, right) => {
    if (left.dayNumber != null && right.dayNumber != null && left.dayNumber !== right.dayNumber) {
      return left.dayNumber - right.dayNumber;
    }
    return priorityRank[right.priority] - priorityRank[left.priority];
  });
  response.json({ tasks });
}

export async function exportTasks(request, response) {
  await accessibleProject(request.params.id, request.user);
  const tasks = await Task.find({ projectId: request.params.id }).select("-_id -projectId -__v").lean();
  response.set("content-disposition", 'attachment; filename="tasks.json"');
  response.type("application/json").send(JSON.stringify({ tasks }, null, 2));
}

export async function importProjectTasks(request, response) {
  const project = await ownedProject(request.params.id, request.user.id);
  await enforceTaskLimit(project.id, request.validated.tasks);
  response.json({ tasks: await importTasks(project.id, request.validated.tasks) });
}

export async function generateProjectTasks(request, response) {
  const project = await ownedProject(request.params.id, request.user.id, { includeToken: true });
  const userWithKey = await User.findById(request.user.id).select("+encryptedAiApiKey");
  const apiKey = userWithKey?.encryptedAiApiKey
    ? decryptToken(userWithKey.encryptedAiApiKey)
    : undefined;

  const generated = await generateBacklog({
    project,
    prompt: request.validated.prompt,
    schedule: request.validated.schedule,
    apiKey,
  });
  const candidateTasks = generated && (generated.tasks || generated.data?.tasks);
  const parsed = tasksImportSchema.safeParse({ tasks: candidateTasks });
  if (!parsed.success) throw new HttpError(502, "AI service returned an invalid task backlog");
  await enforceTaskLimit(project.id, parsed.data.tasks);
  const tasks = await importTasks(project.id, parsed.data.tasks);

  const scheduledDates = tasks
    .filter((t) => t.status === "todo" && t.scheduledAt)
    .map((t) => new Date(t.scheduledAt).getTime())
    .filter((ms) => Number.isFinite(ms))
    .sort((a, b) => a - b);
  if (scheduledDates.length) {
    project.nextRunAt = new Date(scheduledDates[0]);
    await project.save();
  }

  let repoSync = null;
  if (request.validated.syncToRepo) {
    repoSync = await syncTasksJsonToRepo(project, tasks);
  }

  response.status(201).json({ tasks, repoSync });
}

export async function syncProjectTasks(request, response) {
  const project = await ownedProject(request.params.id, request.user.id, { includeToken: true });
  const tasks = await Task.find({ projectId: project.id }).sort({ createdAt: 1 }).lean();
  const repoSync = await syncTasksJsonToRepo(project, tasks);
  response.json({ repoSync });
}

export async function createProjectTask(request, response) {
  const project = await ownedProject(request.params.id, request.user.id);
  await enforceTaskLimit(project.id, 1);
  response.status(201).json({ task: await createTask(project.id, request.validated) });
}

export async function updateProjectTask(request, response) {
  const { accessRole } = await accessibleProject(request.params.id, request.user);
  const updates = request.validated;
  if (accessRole === "reviewer") {
    const allowedKeys = new Set(["status", "notes"]);
    const keys = Object.keys(updates || {});
    if (keys.some((k) => !allowedKeys.has(k))) {
      throw new HttpError(403, "Reviewers can only update task status or notes");
    }
    if (updates.status !== undefined && !["done", "todo"].includes(updates.status)) {
      throw new HttpError(403, "Reviewers can only mark tasks done or return them to todo");
    }
  }
  response.json({
    task: await updateTask(request.params.id, request.params.taskId, updates),
  });
}

export async function deleteProjectTask(request, response) {
  await ownedProject(request.params.id, request.user.id);
  const { taskId } = taskIdSchema.parse(request.params);
  if (await Task.exists({ projectId: request.params.id, dependsOn: taskId })) {
    throw new HttpError(409, "Cannot delete a task required by another task");
  }
  const result = await Task.deleteOne({ projectId: request.params.id, taskId });
  if (!result.deletedCount) throw new HttpError(404, "Task not found");
  response.status(204).end();
}

async function enforceTaskLimit(projectId, incomingTasks) {
  const config = await AdminConfig.findOne({ key: "global" }).lean();
  const existingCount = await Task.countDocuments({ projectId });
  const incomingCount = Array.isArray(incomingTasks)
    ? incomingTasks.length - await Task.countDocuments({
      projectId,
      taskId: { $in: incomingTasks.map((task) => task.taskId).filter(Boolean) },
    })
    : incomingTasks;
  if (existingCount + incomingCount > (config?.maxTasksPerProject || 1000)) {
    throw new HttpError(429, "Project task limit reached");
  }
}
