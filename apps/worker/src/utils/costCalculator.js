/**
 * Calculates AI execution cost in paise:
 * costPaise = (inputTokens * inputRate) + (outputTokens * outputRate)
 *
 * Handles missing usage metadata cleanly without inventing token counts.
 */
export class CostCalculator {
  /**
   * @param {object} [options]
   * @param {number} [options.inputRate=0]
   * @param {number} [options.outputRate=0]
   */
  constructor(options = {}) {
    this.inputRate = Number.isFinite(options.inputRate) && options.inputRate >= 0 ? options.inputRate : 0;
    this.outputRate = Number.isFinite(options.outputRate) && options.outputRate >= 0 ? options.outputRate : 0;
    this.attempts = [];
  }

  /**
   * Extracts valid token counts from usage metadata if present.
   * Returns null fields when metadata is missing instead of inventing counts.
   * @param {object | null | undefined} usage
   */
  normalizeUsage(usage) {
    if (!usage || typeof usage !== "object") {
      return { inputTokens: null, outputTokens: null, available: false };
    }

    const rawInput = usage.inputTokens ?? usage.promptTokens ?? usage.prompt_tokens ?? usage.input_tokens;
    const rawOutput = usage.outputTokens ?? usage.completionTokens ?? usage.completion_tokens ?? usage.output_tokens;

    const inputTokens = typeof rawInput === "number" && Number.isFinite(rawInput) && rawInput >= 0 ? rawInput : null;
    const outputTokens = typeof rawOutput === "number" && Number.isFinite(rawOutput) && rawOutput >= 0 ? rawOutput : null;

    return {
      inputTokens,
      outputTokens,
      available: inputTokens !== null || outputTokens !== null,
    };
  }

  /**
   * Computes cost for a single usage payload.
   * Returns `costPaise: null` when token usage is completely unavailable.
   * @param {object | null | undefined} usage
   * @param {{ inputRate?: number, outputRate?: number }} [rateOverrides]
   */
  calculateAttemptCost(usage, rateOverrides = {}) {
    const normalized = this.normalizeUsage(usage);
    if (!normalized.available) {
      return {
        inputTokens: null,
        outputTokens: null,
        costPaise: null,
        metadataAvailable: false,
      };
    }

    const inRate =
      typeof rateOverrides.inputRate === "number" && Number.isFinite(rateOverrides.inputRate) && rateOverrides.inputRate >= 0
        ? rateOverrides.inputRate
        : this.inputRate;
    const outRate =
      typeof rateOverrides.outputRate === "number" && Number.isFinite(rateOverrides.outputRate) && rateOverrides.outputRate >= 0
        ? rateOverrides.outputRate
        : this.outputRate;

    const inTokens = normalized.inputTokens ?? 0;
    const outTokens = normalized.outputTokens ?? 0;
    const costPaise = Number((inTokens * inRate + outTokens * outRate).toFixed(4));

    return {
      inputTokens: normalized.inputTokens,
      outputTokens: normalized.outputTokens,
      costPaise,
      metadataAvailable: true,
    };
  }

  /**
   * Records an AI generation attempt's usage and returns the attempt record.
   * @param {number} attempt
   * @param {object | null | undefined} usage
   * @param {{ inputRate?: number, outputRate?: number, model?: string }} [meta]
   */
  recordAttempt(attempt, usage, meta = {}) {
    const computed = this.calculateAttemptCost(usage, meta);
    const entry = {
      attempt,
      model: meta.model || null,
      ...computed,
      recordedAt: new Date().toISOString(),
    };
    this.attempts.push(entry);
    return entry;
  }

  /**
   * Returns cumulative totals across all recorded attempts.
   */
  getSummary() {
    const knownAttempts = this.attempts.filter((a) => a.metadataAvailable);
    if (knownAttempts.length === 0) {
      return {
        inputTokens: null,
        outputTokens: null,
        totalCostPaise: null,
        metadataAvailable: false,
        attempts: [...this.attempts],
      };
    }

    let inputTokens = 0;
    let outputTokens = 0;
    let hasInput = false;
    let hasOutput = false;
    let totalCostPaise = 0;

    for (const item of knownAttempts) {
      if (item.inputTokens !== null) {
        inputTokens += item.inputTokens;
        hasInput = true;
      }
      if (item.outputTokens !== null) {
        outputTokens += item.outputTokens;
        hasOutput = true;
      }
      if (item.costPaise !== null) {
        totalCostPaise += item.costPaise;
      }
    }

    return {
      inputTokens: hasInput ? inputTokens : null,
      outputTokens: hasOutput ? outputTokens : null,
      totalCostPaise: Number(totalCostPaise.toFixed(4)),
      metadataAvailable: true,
      attempts: [...this.attempts],
    };
  }

  /**
   * Reports run cost to backend if usage metadata was available.
   * @param {object | null} backendClient
   * @param {string} runId
   */
  async reportToBackend(backendClient, runId) {
    const summary = this.getSummary();
    if (!backendClient || !runId || !summary.metadataAvailable) {
      return summary;
    }
    await backendClient.updateRunStatus(runId, {
      cost: {
        inputTokens: summary.inputTokens,
        outputTokens: summary.outputTokens,
        costPaise: summary.totalCostPaise,
        attempts: summary.attempts,
      },
    });
    return summary;
  }
}
