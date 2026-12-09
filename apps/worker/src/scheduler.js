import { pathToFileURL } from "node:url";
import { loadConfig, extractConfiguredSecrets } from "./config.js";
import { ErrorCodes, WorkerError } from "./errors.js";
import { pickNextTask } from "./pipeline/picker.js";
import { createRedisConnection } from "./queue.js";
import { createBackendClient } from "./utils/backendClient.js";
import { createLogger } from "./utils/logger.js";

const WEEKDAY_MAP = {
  sun: 0,
  mon: 1,
  tue: 2,
  wed: 3,
  thu: 4,
  fri: 5,
  sat: 6,
};

/**
 * Parses a single 5-field cron segment (supports wildcards, step intervals, ranges, and comma lists).
 * @param {string} expr
 * @param {number} min
 * @param {number} max
 * @param {boolean} [isDayOfWeek=false]
 */
function parseCronField(expr, min, max, isDayOfWeek = false) {
  const allowed = new Set();
  const parts = expr.trim().toLowerCase().split(",");

  for (const rawPart of parts) {
    const part = rawPart.trim();
    if (!part) throw new Error(`Empty cron segment in "${expr}"`);

    const [rangePart, stepPart] = part.split("/");
    const step = stepPart !== undefined ? Number(stepPart) : 1;
    if (!Number.isInteger(step) || step <= 0) {
      throw new Error(`Invalid cron step "${stepPart}" in "${expr}"`);
    }

    let start = min;
    let end = max;

    if (rangePart !== "*") {
      if (rangePart.includes("-")) {
        const [aRaw, bRaw] = rangePart.split("-");
        start = normalizeCronToken(aRaw, isDayOfWeek);
        end = normalizeCronToken(bRaw, isDayOfWeek);
      } else {
        start = normalizeCronToken(rangePart, isDayOfWeek);
        end = start;
      }
    }

    if (!Number.isInteger(start) || !Number.isInteger(end) || start < min || end > max || start > end) {
      throw new Error(`Cron value out of range [${min}-${max}] in "${expr}"`);
    }

    for (let v = start; v <= end; v += step) {
      allowed.add(isDayOfWeek && v === 7 ? 0 : v);
    }
  }

  return allowed;
}

function normalizeCronToken(token, isDayOfWeek) {
  if (isDayOfWeek && WEEKDAY_MAP[token] !== undefined) {
    return WEEKDAY_MAP[token];
  }
  const num = Number(token);
  if (!Number.isInteger(num)) {
    throw new Error(`Invalid cron token "${token}"`);
  }
  if (isDayOfWeek && num === 7) return 7;
  return num;
}

/**
 * Parses a standard 5-field cron expression (`min hour dom month dow`).
 * @param {string} cronExpr
 */
export function parseCronExpression(cronExpr) {
  if (typeof cronExpr !== "string") {
    throw new WorkerError(ErrorCodes.VALIDATION_ERROR, "Cron expression must be a string");
  }
  const fields = cronExpr.trim().split(/\s+/);
  if (fields.length !== 5) {
    throw new WorkerError(
      ErrorCodes.VALIDATION_ERROR,
      `Cron expression must have exactly 5 fields, got ${fields.length}: "${cronExpr}"`,
    );
  }

  try {
    return {
      minutes: parseCronField(fields[0], 0, 59),
      hours: parseCronField(fields[1], 0, 23),
      daysOfMonth: parseCronField(fields[2], 1, 31),
      months: parseCronField(fields[3], 1, 12),
      daysOfWeek: parseCronField(fields[4], 0, 7, true),
    };
  } catch (err) {
    throw new WorkerError(ErrorCodes.VALIDATION_ERROR, `Invalid cron expression "${cronExpr}": ${err.message}`, {
      cause: err,
    });
  }
}

/**
 * Extracts calendar components of a Date in a specific IANA timezone.
 * @param {Date} date
 * @param {string} [timeZone="UTC"]
 */
export function getZonedParts(date, timeZone = "UTC") {
  const dtf = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    weekday: "short",
    hourCycle: "h23",
  });

  const parts = {};
  for (const item of dtf.formatToParts(date)) {
    parts[item.type] = item.value;
  }

  const weekdayStr = String(parts.weekday || "").toLowerCase().slice(0, 3);
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    hour: Number(parts.hour) % 24,
    minute: Number(parts.minute),
    dayOfWeek: WEEKDAY_MAP[weekdayStr] ?? date.getUTCDay(),
    slotKey: `${parts.year}-${parts.month}-${parts.day}T${String(Number(parts.hour) % 24).padStart(2, "0")}:${parts.minute}`,
  };
}

/**
 * Checks whether a Date matches a 5-field cron expression in the given IANA timezone.
 */
export function matchesCronInTimezone(cronExpr, date, timeZone = "UTC") {
  const parsed = parseCronExpression(cronExpr);
  const zoned = getZonedParts(date, timeZone);

  const matches =
    parsed.minutes.has(zoned.minute) &&
    parsed.hours.has(zoned.hour) &&
    parsed.daysOfMonth.has(zoned.day) &&
    parsed.months.has(zoned.month) &&
    parsed.daysOfWeek.has(zoned.dayOfWeek);

  return { matches, zoned };
}

/**
 * Checks if a missed execution occurred since `lastRunAt` (within a bounded 24h lookback window).
 */
export function hasMissedCronSlot(cronExpr, lastRunAt, now, timeZone = "UTC") {
  if (!lastRunAt) return false;
  const parsed = parseCronExpression(cronExpr);
  const lastMs = typeof lastRunAt === "number" ? lastRunAt : Date.parse(lastRunAt);
  if (!Number.isFinite(lastMs)) return false;

  const nowMinuteMs = Math.floor(now.getTime() / 60_000) * 60_000;
  const lookbackStartMs = Math.max(Math.floor(lastMs / 60_000) * 60_000 + 60_000, nowMinuteMs - 24 * 60 * 60_000);

  for (let ts = nowMinuteMs - 60_000; ts >= lookbackStartMs; ts -= 60_000) {
    const z = getZonedParts(new Date(ts), timeZone);
    if (
      parsed.minutes.has(z.minute) &&
      parsed.hours.has(z.hour) &&
      parsed.daysOfMonth.has(z.day) &&
      parsed.months.has(z.month) &&
      parsed.daysOfWeek.has(z.dayOfWeek)
    ) {
      return z.slotKey;
    }
  }

  return false;
}

/**
 * Authoritative/Adapter Scheduler for AutoDev.
 *
 * When `mode === "backend"` (default), the backend owns recurring job production and this class
 * provides the worker-side scheduling interface (`evaluateAndTriggerProject`) without running
 * a duplicate cron loop.
 * When `mode === "worker"`, this acts as the single authoritative cron scheduler.
 */
export class WorkerScheduler {
  /**
   * @param {object} options
   * @param {ReturnType<typeof loadConfig>} options.config
   * @param {object} [options.redis]
   * @param {object} [options.backendClient]
   * @param {object} [options.logger]
   * @param {(project: object) => Promise<unknown>} [options.onTriggerRun]
   */
  constructor(options) {
    this.config = options.config;
    this.mode = options.config.scheduler.mode;
    this.pollIntervalMs = options.config.scheduler.pollIntervalMs;
    this.globalConcurrency = options.config.scheduler.globalConcurrency;
    this.missedPolicy = options.config.scheduler.missedPolicy;
    this.logger =
      options.logger ||
      createLogger({
        level: this.config.logLevel,
        secrets: extractConfiguredSecrets(this.config),
      });
    this.backendClient = options.backendClient || createBackendClient(this.config, this.logger.redact);
    this.ownsRedis = !options.redis;
    this.redis = options.redis || createRedisConnection(this.config.redis.url, this.logger);
    this.onTriggerRun = options.onTriggerRun || null;
    this.timer = null;
    this.activeTriggers = 0;
  }

  isProjectEligible(project) {
    if (!project || typeof project !== "object") return false;
    if (project.isActive === false || project.paused === true || project.isPaused === true) return false;
    const status = String(project.status || "").toUpperCase();
    if (status === "PAUSED" || status === "INACTIVE" || status === "ARCHIVED") return false;
    const hasScheduledTasks =
      Array.isArray(project.tasks) &&
      project.tasks.some((t) => String(t?.status || "").toLowerCase() === "todo" && t?.scheduledAt);
    return Boolean(
      project.cronExpression ||
        project.schedule?.cron ||
        (project.scheduleIntervalMinutes || 0) > 0 ||
        hasScheduledTasks,
    );
  }

  /**
   * Claims a Redis deduplication slot so restarts or multiple worker instances
   * never schedule the same project twice for the same slot.
   */
  async claimScheduleSlot(projectId, slotKey, ttlMs = 180_000) {
    if (!this.redis || typeof this.redis.set !== "function") return true;
    const key = `autodev:scheduler:slot:${projectId}:${slotKey}`;
    const res = await this.redis.set(key, "1", "PX", ttlMs, "NX");
    return res === "OK";
  }

  async isProjectLocked(projectId) {
    if (!this.redis || typeof this.redis.exists !== "function") return false;
    const exists = await this.redis.exists(`autodev:lock:project:${projectId}`);
    return Number(exists) > 0;
  }

  /**
   * Evaluates a project's schedule for `now` and triggers execution if due.
   * Safe to call either from backend-driven trigger hooks (`mode=backend`) or the worker cron loop (`mode=worker`).
   */
  async evaluateAndTriggerProject(project, now = new Date()) {
    if (!this.isProjectEligible(project)) {
      return { triggered: false, reason: "INELIGIBLE_OR_PAUSED" };
    }

    if (this.activeTriggers >= this.globalConcurrency) {
      return { triggered: false, reason: "GLOBAL_CONCURRENCY_REACHED" };
    }

    const projectId = String(project.id || project._id || project.projectId);
    if (await this.isProjectLocked(projectId)) {
      return { triggered: false, reason: "OVERLAPPING_RUN_LOCKED" };
    }

    const cronExpr = project.cronExpression || project.schedule?.cron;
    const timeZone = project.timezone || project.schedule?.timezone || "UTC";

    if (Array.isArray(project.tasks) && project.tasks.length > 0) {
      const nowMs = now instanceof Date ? now.getTime() : Date.parse(now);
      const picked = pickNextTask({
        tasks: project.tasks,
        project,
        activeRuns: project.activeRuns || [],
        respectSchedule: true,
        now,
      });
      const dueTask = picked.eligibleTasks.find(
        (t) => t.scheduledAt && Number.isFinite(Date.parse(t.scheduledAt)) && Date.parse(t.scheduledAt) <= nowMs,
      );
      if (dueTask) {
        const dueTaskId = String(dueTask.taskId || dueTask.code || dueTask.id || dueTask._id || "");
        const taskSlot = `task:${dueTaskId}:${dueTask.scheduledAt}`;
        const claimedTask = await this.claimScheduleSlot(projectId, taskSlot, 86_400_000);
        if (claimedTask) {
          this.activeTriggers += 1;
          try {
            let result;
            if (this.onTriggerRun) {
              result = await this.onTriggerRun(project, {
                slot: taskSlot,
                timeZone,
                taskId: dueTaskId,
              });
            } else {
              result = await this.backendClient.enqueueRun({
                projectId,
                taskId: dueTaskId,
                trigger: "schedule",
                scheduledSlot: taskSlot,
                timeZone,
              });
            }
            this.logger.info("Scheduled time-bound task triggered for project", {
              projectId,
              taskId: dueTaskId,
              slot: taskSlot,
              timeZone,
            });
            return { triggered: true, slot: taskSlot, taskId: dueTaskId, result };
          } finally {
            this.activeTriggers = Math.max(0, this.activeTriggers - 1);
          }
        }
        return { triggered: false, reason: "ALREADY_SCHEDULED_FOR_SLOT" };
      }
    }

    if (!cronExpr) {
      return { triggered: false, reason: "NOT_DUE" };
    }

    const { matches, zoned } = matchesCronInTimezone(cronExpr, now, timeZone);
    let targetSlot = matches ? zoned.slotKey : null;

    if (!targetSlot && this.missedPolicy === "run_once") {
      const missedSlot = hasMissedCronSlot(cronExpr, project.lastScheduledRunAt || project.lastRunAt, now, timeZone);
      if (missedSlot) {
        targetSlot = `missed:${missedSlot}`;
      }
    }

    if (!targetSlot) {
      return { triggered: false, reason: "NOT_DUE" };
    }

    const claimed = await this.claimScheduleSlot(projectId, targetSlot);
    if (!claimed) {
      return { triggered: false, reason: "ALREADY_SCHEDULED_FOR_SLOT" };
    }

    this.activeTriggers += 1;
    try {
      let result;
      if (this.onTriggerRun) {
        result = await this.onTriggerRun(project, { slot: targetSlot, timeZone });
      } else {
        result = await this.backendClient.enqueueRun({
          projectId,
          trigger: "schedule",
          scheduledSlot: targetSlot,
          timeZone,
        });
      }
      this.logger.info("Scheduled run triggered for project", {
        projectId,
        slot: targetSlot,
        timeZone,
      });
      return { triggered: true, slot: targetSlot, result };
    } finally {
      this.activeTriggers = Math.max(0, this.activeTriggers - 1);
    }
  }

  /**
   * Executes one scheduler poll tick (authoritative only when SCHEDULER_MODE=worker).
   */
  async tick(now = new Date()) {
    if (this.mode !== "worker") {
      return { mode: this.mode, skipped: true, reason: "BACKEND_OWNS_SCHEDULING" };
    }

    const response = await this.backendClient.getScheduledProjects();
    const projects = Array.isArray(response) ? response : response?.projects || [];
    const results = [];

    for (const project of projects) {
      if (this.activeTriggers >= this.globalConcurrency) break;
      try {
        const res = await this.evaluateAndTriggerProject(project, now);
        results.push({ projectId: project.id || project._id, ...res });
      } catch (err) {
        this.logger.error("Scheduler evaluation failed for project", {
          projectId: project.id || project._id,
          error: err?.message || String(err),
        });
      }
    }

    return { mode: this.mode, skipped: false, results };
  }

  start() {
    if (this.mode !== "worker") {
      this.logger.info("Scheduler running in backend-authoritative adapter mode (worker cron loop disabled)", {
        mode: this.mode,
      });
      return;
    }
    if (this.timer) return;

    this.logger.info("Starting authoritative worker cron scheduler", {
      pollIntervalMs: this.pollIntervalMs,
      globalConcurrency: this.globalConcurrency,
      missedPolicy: this.missedPolicy,
    });

    this.timer = setInterval(() => {
      void this.tick(new Date());
    }, this.pollIntervalMs);
    if (typeof this.timer.unref === "function") {
      this.timer.unref();
    }
  }

  async stop() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (this.ownsRedis && this.redis && typeof this.redis.quit === "function") {
      try {
        await this.redis.quit();
      } catch {
        this.redis.disconnect?.();
      }
    }
  }
}

async function runStandaloneScheduler() {
  await import("dotenv/config");
  const config = loadConfig();
  const logger = createLogger({
    level: config.logLevel,
    secrets: extractConfiguredSecrets(config),
  });
  const scheduler = new WorkerScheduler({ config, logger });
  scheduler.start();

  const onSignal = async () => {
    await scheduler.stop();
    process.exit(0);
  };
  process.on("SIGINT", onSignal);
  process.on("SIGTERM", onSignal);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runStandaloneScheduler().catch((err) => {
    console.error("Failed to start scheduler:", err);
    process.exit(1);
  });
}
