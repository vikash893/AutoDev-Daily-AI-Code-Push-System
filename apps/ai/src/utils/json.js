import { createHash } from "node:crypto";

/**
 * Computes lowercase SHA-256 hex digest of UTF-8 text.
 * @param {string} content
 */
export function sha256(content) {
  return createHash("sha256").update(String(content ?? ""), "utf8").digest("hex");
}

/**
 * Strips markdown code fences and extracts the outermost JSON object from LLM text output.
 * @param {string} rawText
 */
export function extractJson(rawText) {
  if (typeof rawText !== "string" || !rawText.trim()) {
    throw new Error("AI provider returned empty output");
  }

  const trimmed = rawText.trim();
  const fencedMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  const candidate = fencedMatch ? fencedMatch[1].trim() : trimmed;

  try {
    return JSON.parse(candidate);
  } catch {
    const firstBrace = candidate.indexOf("{");
    const lastBrace = candidate.lastIndexOf("}");
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      return JSON.parse(candidate.slice(firstBrace, lastBrace + 1));
    }
    throw new Error("AI provider returned non-JSON output");
  }
}
