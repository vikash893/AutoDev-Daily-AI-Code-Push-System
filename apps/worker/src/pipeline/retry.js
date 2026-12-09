import { assertWorkerEnabled } from "../safety/killSwitch.js";
import { redact } from "../utils/redact.js";

export async function executeWithRetries(options) {
  let previousPatch = null;
  let errorOutput = "";
  const attempts = [];

  for (let attempt = 1; attempt <= options.maxRetries + 1; attempt += 1) {
    await assertWorkerEnabled(options.redis);
    await options.ensureActive?.();
    await options.logger(
      attempt === 1 ? "GENERATE_CODE" : "RETRY",
      attempt === 1
        ? "Requesting an implementation patch"
        : `Requesting correction, attempt ${attempt - 1} of ${options.maxRetries}`,
      { attempt, maxRetries: options.maxRetries },
    );
    const patch = await options.generate({
      runId: options.runId,
      task: options.task,
      conventions: options.context.conventions,
      repoTree: options.context.repoTree,
      contextFiles: options.context.contextFiles,
      previousPatch,
      errorOutput,
      attempt,
      maxTokens: options.maxTokens,
    });

    await assertWorkerEnabled(options.redis);
    await options.ensureActive?.();
    await options.logger("APPLY_PATCH", "Validating and applying AI patch", {
      attempt,
      changedFiles: patch.operations.length,
    });
    const applied = await options.apply(patch);
    await assertWorkerEnabled(options.redis);
    await options.ensureActive?.();
    const verification = await options.verify();
    attempts.push({
      attempt,
      summary: redact(patch.summary),
      applied,
      verification,
    });
    if (verification.passed) {
      return {
        passed: true,
        attempts,
        finalPatch: patch,
        changedFiles: applied.files,
      };
    }
    if (verification.needsHuman) {
      return {
        passed: false,
        needsHuman: true,
        attempts,
        finalPatch: patch,
        changedFiles: applied.files,
      };
    }

    previousPatch = patch;
    errorOutput = verification.errorOutput;
    if (attempt <= options.maxRetries) {
      await options.logger(
        "RETRY",
        "Verification failed; asking AI to correct the patch",
        {
          attempt,
          failedChecks: verification.results
            .filter((result) => result.exitCode !== 0)
            .map((result) => result.step),
        },
        "warn",
      );
    }
  }

  return {
    passed: false,
    attempts,
    finalPatch: previousPatch,
    changedFiles: attempts.flatMap(({ applied }) => applied.files),
  };
}
