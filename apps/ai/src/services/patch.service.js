import { buildPatchPrompt } from "../prompts/patch.prompt.js";
import { resolveProvider } from "../providers/index.js";
import { generatePatchRequestSchema, patchSchema } from "../schemas/ai.schemas.js";
import { extractJson, sha256 } from "../utils/json.js";

const TEST_FILE_RE = /(?:^|\/)(?:tests?|__tests__)\/|(?:\.test|\.spec)\.[jt]sx?$/i;
const TRIVIAL_ASSERTION_RE =
  /expect\(\s*(?:true|1)\s*\)\.to(?:Be|Equal)\(\s*(?:true|1)\s*\)|assert\.(?:ok\(\s*true\s*\)|equal\(\s*true\s*,\s*true\s*\))/i;

/**
 * Heuristic detector for empty or trivially always-passing AI-generated tests (PS 08 P2).
 */
export function detectTrivialTests(operations = []) {
  const warnings = [];
  for (const op of operations) {
    if (!TEST_FILE_RE.test(op.path || "")) continue;
    const text = op.action === "edit" ? op.replace || "" : op.content || "";
    if (!text.trim()) continue;

    if (TRIVIAL_ASSERTION_RE.test(text)) {
      warnings.push(`Trivial always-true test assertion detected in "${op.path}"`);
    } else if (/(?:it|test)\s*\(\s*["'`][^"'`]+["'`]\s*,\s*(?:async\s*)?\(\s*\)\s*=>\s*\{\s*\}\s*\)/.test(text)) {
      warnings.push(`Empty test body detected in "${op.path}"`);
    }
  }
  return warnings;
}

export async function generateCodePatch(rawInput, deps = {}) {
  const parsedRequest = generatePatchRequestSchema.parse(rawInput);
  const prompt = buildPatchPrompt(parsedRequest);

  const provider =
    deps.provider ||
    resolveProvider({
      model: parsedRequest.model,
      env: deps.env || process.env,
      apiKey: parsedRequest.apiKey || "",
    });

  const hashByPath = new Map(
    parsedRequest.contextFiles.map((file) => [file.path, file.sha256 || sha256(file.content)]),
  );

  let lastResult = null;
  let validated = null;
  let lastError = null;

  // Allow 1 automatic JSON/schema repair attempt (PS 08 Page 12)
  for (let repairAttempt = 0; repairAttempt <= 1; repairAttempt++) {
    const userPrompt =
      repairAttempt === 0
        ? prompt.user
        : [
            prompt.user,
            "",
            `REPAIR PREVIOUS OUTPUT: Your prior output failed validation (${lastError?.message || "invalid JSON"}).`,
            'Return ONLY valid JSON matching { "summary": "...", "operations": [...] }.',
          ].join("\n");

    lastResult = await provider.run({
      kind: "patch",
      input: parsedRequest,
      system: prompt.system,
      user: userPrompt,
      maxTokens: parsedRequest.maxTokens,
    });

    try {
      const json = extractJson(lastResult.text);
      if (Array.isArray(json?.operations)) {
        json.operations = json.operations.map((op) => {
          if (op?.action === "replace" && !op.expectedHash && hashByPath.has(op.path)) {
            return { ...op, expectedHash: hashByPath.get(op.path) };
          }
          return op;
        });
      }
      validated = patchSchema.parse(json);
      break;
    } catch (err) {
      lastError = err;
    }
  }

  if (!validated) {
    throw lastError;
  }

  const warnings = detectTrivialTests(validated.operations);

  return {
    operations: validated.operations,
    summary: validated.summary,
    patch: JSON.stringify(validated),
    warnings,
    usage: lastResult.usage,
    model: lastResult.model,
    provider: lastResult.provider,
  };
}
