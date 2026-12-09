import { buildBacklogPrompt } from "../prompts/backlog.prompt.js";
import { resolveProvider } from "../providers/index.js";
import { generateBacklogRequestSchema, generateBacklogResponseSchema } from "../schemas/ai.schemas.js";
import { extractJson } from "../utils/json.js";
import { computeTimeBoundSlots } from "./schedule.service.js";

export async function generateTaskBacklog(rawInput, deps = {}) {
  const parsedRequest = generateBacklogRequestSchema.parse(rawInput);
  const slots = computeTimeBoundSlots(parsedRequest.schedule, deps.now);
  const prompt = buildBacklogPrompt({
    prompt: parsedRequest.prompt,
    project: parsedRequest.project,
    slots,
  });

  const provider =
    deps.provider ||
    resolveProvider({
      model: parsedRequest.model,
      env: deps.env || process.env,
      apiKey: parsedRequest.apiKey || "",
    });

  let lastResult = null;
  let validated = null;
  let lastError = null;

  for (let repairAttempt = 0; repairAttempt <= 1; repairAttempt++) {
    const userPrompt =
      repairAttempt === 0
        ? prompt.user
        : [
            prompt.user,
            "",
            `REPAIR PREVIOUS OUTPUT: Your prior JSON failed schema validation with: ${lastError?.message || "invalid JSON"}.`,
            "Return ONLY valid JSON matching { \"tasks\": [...] }.",
          ].join("\n");

    lastResult = await provider.run({
      kind: "backlog",
      input: { ...parsedRequest, slots },
      system: prompt.system,
      user: userPrompt,
      maxTokens: 4096,
    });

    try {
      const json = extractJson(lastResult.text);
      validated = generateBacklogResponseSchema.parse(json);
      break;
    } catch (err) {
      lastError = err;
    }
  }

  if (!validated) {
    throw lastError;
  }

  const tasks = validated.tasks.map((task, idx) => {
    const slot = slots[idx];
    return {
      ...task,
      ...(slot ? { dayNumber: slot.dayNumber, scheduledAt: slot.scheduledAt } : {}),
    };
  });

  return {
    tasks,
    scheduleSlots: slots,
    usage: lastResult.usage,
    model: lastResult.model,
    provider: lastResult.provider,
  };
}
