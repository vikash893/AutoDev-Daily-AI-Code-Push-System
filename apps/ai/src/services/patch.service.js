import { buildPatchPrompt } from "../prompts/patch.prompt.js";
import { resolveProvider } from "../providers/index.js";
import { generatePatchRequestSchema, patchSchema } from "../schemas/ai.schemas.js";
import { extractJson, sha256 } from "../utils/json.js";

export async function generateCodePatch(rawInput, deps = {}) {
  const parsedRequest = generatePatchRequestSchema.parse(rawInput);
  const prompt = buildPatchPrompt(parsedRequest);

  const provider = deps.provider || resolveProvider({ model: parsedRequest.model, env: deps.env || process.env });
  const result = await provider.run({
    kind: "patch",
    input: parsedRequest,
    system: prompt.system,
    user: prompt.user,
    maxTokens: parsedRequest.maxTokens,
  });

  const json = extractJson(result.text);

  // Fill expectedHash for replace ops from provided contextFiles if model omitted it
  const hashByPath = new Map(
    parsedRequest.contextFiles.map((file) => [file.path, file.sha256 || sha256(file.content)]),
  );

  if (Array.isArray(json?.operations)) {
    json.operations = json.operations.map((op) => {
      if (op?.action === "replace" && !op.expectedHash && hashByPath.has(op.path)) {
        return { ...op, expectedHash: hashByPath.get(op.path) };
      }
      return op;
    });
  }

  const validated = patchSchema.parse(json);

  return {
    operations: validated.operations,
    summary: validated.summary,
    patch: JSON.stringify(validated),
    usage: result.usage,
    model: result.model,
    provider: result.provider,
  };
}
