import { randomUUID } from "node:crypto";
import { Task } from "../models/Task.js";
import { HttpError } from "../utils/http-error.js";

export function assertAcyclicTasks(tasks) {
  const byId = new Map(tasks.map((task) => [task.taskId, task]));
  if (byId.size !== tasks.length) throw new HttpError(400, "Task IDs must be unique");
  const states = new Map();
  function visit(taskId) {
    const state = states.get(taskId);
    if (state === "visiting") throw new HttpError(400, "Task dependencies contain a cycle");
    if (state === "visited") return;
    states.set(taskId, "visiting");
    const task = byId.get(taskId);
    for (const dependency of task?.dependsOn || []) {
      if (!byId.has(dependency)) throw new HttpError(400, `Unknown task dependency: ${dependency}`);
      visit(dependency);
    }
    states.set(taskId, "visited");
  }
  for (const taskId of byId.keys()) visit(taskId);
}

export async function createTask(projectId, input) {
  const task = { ...input, projectId, taskId: input.taskId || randomUUID() };
  const existing = await Task.find({ projectId }).select("taskId dependsOn").lean();
  assertAcyclicTasks([...existing, task]);
  return Task.create(task);
}

export async function updateTask(projectId, taskId, updates) {
  const current = await Task.findOne({ projectId, taskId });
  if (!current) throw new HttpError(404, "Task not found");
  const prospective = await Task.find({ projectId }).select("taskId dependsOn").lean();
  const next = prospective.map((task) => task.taskId === taskId
    ? { ...task, ...updates, taskId }
    : task);
  assertAcyclicTasks(next);
  Object.assign(current, updates);
  await current.save();
  return current;
}

export async function importTasks(projectId, inputs) {
  const current = await Task.find({ projectId }).select("taskId dependsOn").lean();
  const incoming = inputs.map((task) => ({ ...task, taskId: task.taskId || randomUUID() }));
  const replacementIds = new Set(incoming.map((task) => task.taskId));
  const combined = [
    ...current.filter((task) => !replacementIds.has(task.taskId)),
    ...incoming,
  ];
  assertAcyclicTasks(combined);
  const operations = incoming.map((task) => ({
    updateOne: {
      filter: { projectId, taskId: task.taskId },
      update: { $set: { ...task, projectId } },
      upsert: true,
    },
  }));
  if (operations.length) await Task.bulkWrite(operations, { ordered: true });
  return Task.find({ projectId }).sort({ createdAt: 1 });
}
