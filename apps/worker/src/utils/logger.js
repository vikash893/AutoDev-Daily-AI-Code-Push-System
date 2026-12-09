import { LogSteps } from "../errors.js";
import { createRedactor } from "../safety/redact.js";

const LOG_LEVELS = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

export const VALID_LOG_STEPS = new Set(Object.values(LogSteps));

/**
 * Structured execution logger that redacts secrets before writing to stdout
 * and forwarding live execution events to the backend API.
 */
export class WorkerLogger {
  /**
   * @param {object} [options]
   * @param {string} [options.level="info"]
   * @param {string[]} [options.secrets=[]]
   * @param {object | null} [options.backendClient=null]
   * @param {(line: string) => void} [options.writeFn]
   */
  constructor(options = {}) {
    this.level = options.level || "info";
    this.levelRank = LOG_LEVELS[this.level] ?? LOG_LEVELS.info;
    this.redact = createRedactor(options.secrets || []);
    this.backendClient = options.backendClient || null;
    this.writeFn = options.writeFn || ((line) => console.log(line));
    this.events = [];
  }

  shouldLog(level) {
    return (LOG_LEVELS[level] ?? LOG_LEVELS.info) >= this.levelRank;
  }

  log(level, message, metadata = {}) {
    if (!this.shouldLog(level)) return;
    const entry = {
      level,
      message: String(this.redact(message)),
      timestamp: new Date().toISOString(),
      metadata: this.redact(metadata),
    };
    this.writeFn(JSON.stringify(entry));
  }

  debug(message, metadata) {
    this.log("debug", message, metadata);
  }

  info(message, metadata) {
    this.log("info", message, metadata);
  }

  warn(message, metadata) {
    this.log("warn", message, metadata);
  }

  error(message, metadata) {
    this.log("error", message, metadata);
  }

  /**
   * Emits a structured live execution event matching the worker logging contract.
   * Failures sending logs to the backend are recorded locally without crashing execution.
   *
   * @param {object} params
   * @param {string} params.runId
   * @param {string} params.step
   * @param {"RUNNING" | "SUCCEEDED" | "FAILED" | "SKIPPED"} params.status
   * @param {string} params.message
   * @param {number | null} [params.duration=null]
   * @param {Record<string, unknown>} [params.metadata={}]
   */
  async emitEvent({ runId, step, status, message, duration = null, metadata = {} }) {
    const logLevel = status === "FAILED" ? "error" : "info";
    const event = {
      runId,
      step,
      level: logLevel,
      status,
      message: String(this.redact(message)),
      timestamp: new Date().toISOString(),
      duration: duration ?? null,
      metadata: this.redact(metadata),
    };

    this.events.push(event);

    if (this.shouldLog(logLevel)) {
      this.writeFn(JSON.stringify({ level: logLevel, ...event }));
    }

    if (this.backendClient && runId) {
      try {
        await this.backendClient.sendRunLog(runId, event);
      } catch (err) {
        this.warn("Failed to send live log event to backend", {
          runId,
          step,
          error: err?.message || String(err),
        });
      }
    }

    return event;
  }

  getEvents() {
    return [...this.events];
  }
}

export function createLogger(options) {
  return new WorkerLogger(options);
}
