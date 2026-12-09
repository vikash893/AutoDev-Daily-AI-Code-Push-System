import { patchSchema } from "@autodev/contracts/patch.schema";
import { redact } from "../utils/redact.js";

export async function generatePatch(input, options = {}) {
  const endpoint =
    options.endpoint || `${options.apiUrl}/api/v1/internal/ai/generate-patch`;
  if (!options.serviceToken)
    throw new Error("Worker service token is required for AI requests");

  const controller = new AbortController();
  const timeout = setTimeout(
    () => controller.abort(),
    options.timeoutMs || 120000,
  );
  let response;
  try {
    response = await (options.fetchImpl || fetch)(endpoint, {
      method: "POST",
      headers: {
        authorization: `Bearer ${options.serviceToken}`,
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify({
        runId: input.runId,
        task: input.task,
        conventions: input.conventions,
        repoTree: input.repoTree,
        contextFiles: input.contextFiles,
        previousPatch: input.previousPatch || null,
        errorOutput: redact(input.errorOutput || ""),
        attempt: input.attempt,
        maxTokens: input.maxTokens,
      }),
      signal: controller.signal,
    });
  } catch (error) {
    if (error.name === "AbortError")
      throw new Error("AI patch generation timed out");
    throw new Error(`AI patch request failed: ${error.message}`, {
      cause: error,
    });
  } finally {
    clearTimeout(timeout);
  }

  const text = await response.text();
  if (
    Buffer.byteLength(text, "utf8") >
    (options.maxResponseBytes || 2 * 1024 * 1024)
  ) {
    throw new Error(
      "AI service response exceeded the configured patch size limit",
    );
  }
  if (!response.ok) {
    throw new Error(
      `AI service request failed (${response.status}): ${redact(text).slice(0, 1000)}`,
    );
  }

  let payload;
  try {
    payload = JSON.parse(text);
  } catch {
    throw new Error("AI service returned invalid JSON");
  }
  const candidate = payload.patch ?? payload;
  let patch;
  try {
    patch = typeof candidate === "string" ? JSON.parse(candidate) : candidate;
  } catch {
    throw new Error("AI service returned a patch that is not valid JSON");
  }
  const validated = patchSchema.safeParse(patch);
  if (!validated.success) {
    throw new Error(
      `AI service returned an invalid patch: ${validated.error.message}`,
    );
  }
  return validated.data;
}
