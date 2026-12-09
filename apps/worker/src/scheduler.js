import { randomUUID } from "node:crypto";
import cron from "node-cron";
import { acquireProjectLock } from "./safety/lock.js";
import {
  selectNextTask,
  assertClaimedTaskEligible,
} from "./pipeline/picker.js";
import { enqueueRun } from "./queue.js";
import { assertWorkerEnabled, PAUSE_KEY } from "./safety/killSwitch.js";
import { redact } from "./utils/redact.js";

function assertTimezone(timezone) {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: timezone }).format();
  } catch {
    throw new Error(`Invalid project timezone: ${timezone}`);
  }
}

export async function pickAndEnqueueProject({
  project,
  backend,
  queue,
  redis,
  source = "schedule",
}) {
  if (!project?.active || !project.id) return null;
  const release = await acquireProjectLock(
    redis,
    `schedule-${project.id}`,
    randomUUID(),
    { ttlMs: 30000 },
  );
  if (!release) return null;

  try {
    await assertWorkerEnabled(redis);
    if ((await redis.get(PAUSE_KEY)) === "1") return null;
    if (await redis.get(`autodev:project-lock:${project.id}`)) return null;
    const response = await backend.getEligibleTasks(project.id);
    const tasks = Array.isArray(response) ? response : response?.tasks;
    const task = selectNextTask(tasks, project);
    if (!task) return null;

    const claimed = await backend.claimTask(project.id, task.id, source);
    if (!claimed) return null;
    const payload = assertClaimedTaskEligible(claimed);
    await enqueueRun(queue, payload);
    return payload;
  } finally {
    await release();
  }
}

export async function startScheduler({
  backend,
  queue,
  redis,
  logger,
  config,
}) {
  if (!config.scheduleEnabled) return () => {};
  const response = await backend.getActiveProjects();
  const projects = Array.isArray(response) ? response : response?.projects;
  if (!Array.isArray(projects)) {
    throw new Error("Backend active-project response must be an array");
  }

  const activeProjects = projects
    .filter((project) => project.active)
    .map((project) => {
      const timezone = project.timezone || "UTC";
      assertTimezone(timezone);
      const expression = project.schedule?.cron || config.scheduleCron;
      if (!cron.validate(expression)) {
        throw new Error(
          `Invalid schedule expression for project ${project.id}`,
        );
      }
      return { project, timezone, expression };
    });
  const schedules = [];
  try {
    for (const { project, timezone, expression } of activeProjects) {
      const task = cron.schedule(
        expression,
        async () => {
          try {
            const claimed = await pickAndEnqueueProject({
              project,
              backend,
              queue,
              redis,
              source: "schedule",
            });
            if (claimed) {
              await logger("PICK_TASK", "Scheduled task queued", {
                projectId: project.id,
                taskId: claimed.task.id,
              });
            }
          } catch (error) {
            console.error(
              JSON.stringify({
                level: "error",
                event: "SCHEDULER_ERROR",
                projectId: project.id,
                message: redact(error.message),
              }),
            );
          }
        },
        { timezone, noOverlap: true },
      );
      schedules.push(task);
    }
  } catch (error) {
    for (const task of schedules) task.stop();
    throw error;
  }

  return () => {
    for (const task of schedules) task.stop();
  };
}
