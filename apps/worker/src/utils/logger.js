import { redact, redactObject } from "./redact.js";

export function createLogger({ runId, backend, service = "worker" }) {
  return async function log(step, message, metadata = {}, level = "info") {
    const event = {
      step,
      level,
      message: redact(message),
      metadata: redactObject(metadata),
      timestamp: new Date().toISOString(),
    };
    console.log(JSON.stringify({ service, runId, ...event }));
    try {
      await backend.emitLog(runId, event);
    } catch (error) {
      console.error(
        JSON.stringify({
          service,
          runId,
          level: "error",
          message: `Failed to deliver run log: ${redact(error.message)}`,
        }),
      );
      throw error;
    }
  };
}
