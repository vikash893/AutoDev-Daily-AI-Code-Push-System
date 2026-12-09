import { buildBacklogPrompt } from "../prompts/backlog.prompt.js";
import { resolveProvider } from "../providers/index.js";
import { generateBacklogRequestSchema, generateBacklogResponseSchema } from "../schemas/ai.schemas.js";
import { extractJson } from "../utils/json.js";

export async function generateTaskBacklog(rawInput, deps = {}) {
  const parsedRequest = generateBacklogRequestSchema.parse(rawInput);
  const prompt = buildBacklogPrompt({
    prompt: parsedRequest.prompt,
    project: parsedRequest.project,
  });

  const provider = deps.provider || resolveProvider({ model: parsedRequest.model, env: deps.env || process.env });
  const result = await provider.run({
    kind: "backlog",
    input: parsedRequest,
    system: prompt.system,
    user: prompt.user,
    maxTokens: 4096,
  });

  const json = extractJson(result.text);
  const validated = generateBacklogResponseSchema.parse(json);

  return {
    tasks: validated.tasks,
    usage: result.usage,
    model: result.model,
    provider: result.provider,
  };
}
