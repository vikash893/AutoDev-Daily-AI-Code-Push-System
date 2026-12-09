const DEFAULT_COST_PER_MILLION_TOKENS = 0.002;

export function estimateTokens(value) {
  return Math.ceil(Buffer.byteLength(String(value ?? ""), "utf8") / 4);
}

export function estimateCost(
  inputTokens,
  outputTokens,
  costPerMillion = DEFAULT_COST_PER_MILLION_TOKENS,
) {
  if (![inputTokens, outputTokens, costPerMillion].every(Number.isFinite)) {
    throw new TypeError("Token counts and cost must be finite numbers");
  }
  if (inputTokens < 0 || outputTokens < 0 || costPerMillion < 0) {
    throw new RangeError("Token counts and cost cannot be negative");
  }
  return ((inputTokens + outputTokens) * costPerMillion) / 1_000_000;
}
