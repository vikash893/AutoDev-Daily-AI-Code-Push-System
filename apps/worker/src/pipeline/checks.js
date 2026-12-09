import fs from "node:fs/promises";
import path from "node:path";
import { ErrorCodes, WorkerError } from "../errors.js";
import { redact } from "../safety/redact.js";

const CHECK_ORDER = ["install", "lint", "test", "build"];

const FAILURE_CODE_BY_STEP = {
  install: ErrorCodes.SANDBOX_EXECUTION_ERROR,
  lint: ErrorCodes.LINT_FAILED,
  test: ErrorCodes.TEST_FAILED,
  build: ErrorCodes.BUILD_FAILED,
};

/**
 * Resolves the ordered list of verification checks from project configuration and package.json.
 * Order is strictly: install -> lint -> test -> build.
 */
export async function resolveVerificationPlan({ workspaceDir, project = {}, run = {} }) {
  let pkg = null;
  try {
    const raw = await fs.readFile(path.join(workspaceDir, "package.json"), "utf8");
    pkg = JSON.parse(raw);
  } catch {
    pkg = null;
  }

  const configured = run.checks || project.checks || project.commands || {
    ...(project.installCommand ? { install: project.installCommand } : {}),
    ...(project.lintCommand ? { lint: project.lintCommand } : {}),
    ...(project.testCommand ? { test: project.testCommand } : {}),
    ...(project.buildCommand ? { build: project.buildCommand } : {}),
  };
  const scripts = pkg?.scripts || {};
  const hasLockfile = await fileExists(path.join(workspaceDir, "package-lock.json"));
  const hasDependencies =
    Boolean(pkg?.dependencies && Object.keys(pkg.dependencies).length > 0) ||
    Boolean(pkg?.devDependencies && Object.keys(pkg.devDependencies).length > 0);

  const plan = [];

  for (const name of CHECK_ORDER) {
    const explicit = configured[name];
    let command = null;
    let required = true;

    if (typeof explicit === "string") {
      command = explicit.trim() || null;
    } else if (explicit && typeof explicit === "object") {
      if (explicit.enabled === false) {
        command = null;
      } else {
        command = typeof explicit.command === "string" ? explicit.command.trim() : null;
        required = explicit.required !== false;
      }
    } else {
      // Infer safe defaults from package.json
      if (name === "install") {
        if (hasDependencies) {
          command = hasLockfile ? "npm ci --ignore-scripts" : "npm install --ignore-scripts";
        }
      } else if (scripts[name]) {
        // Ignore placeholder npm test script that immediately fails without real tests unless explicitly configured
        if (name === "test" && String(scripts.test).includes("no test specified")) {
          command = null;
        } else {
          command = `npm run ${name}`;
        }
      }
    }

    if (command) {
      plan.push({
        name,
        command,
        required,
      });
    }
  }

  return plan;
}

async function fileExists(target) {
  try {
    await fs.access(target);
    return true;
  } catch {
    return false;
  }
}

/**
 * Runs verification checks in strict order inside the sandbox:
 * 1. Installation
 * 2. Lint
 * 3. Test
 * 4. Build
 *
 * Stops immediately when a required check fails.
 * A passing build alone never counts as passing verification.
 */
export async function runVerificationChecks({
  workspaceDir,
  executor,
  config,
  project = {},
  run = {},
  runId,
  killSwitch,
  signal,
  logger,
  secrets = [],
}) {
  const plan = await resolveVerificationPlan({ workspaceDir, project, run });
  const results = [];

  if (plan.length === 0) {
    throw new WorkerError(
      ErrorCodes.SANDBOX_EXECUTION_ERROR,
      "No verification checks configured or detected in repository (cannot verify changes safely)",
      { retryable: false },
    );
  }

  for (const check of plan) {
    if (killSwitch) {
      await killSwitch.assertActive({ runId, projectId: project.id || run.projectId, project, signal });
    }

    const networkMode =
      check.name === "install"
        ? config.sandbox.installNetworkMode || "bridge"
        : config.sandbox.networkMode || "none";

    logger?.info(`Running verification step: ${check.name}`, {
      runId,
      check: check.name,
      command: check.command,
      required: check.required,
      networkMode,
    });

    const startTime = Date.now();
    let execResult;
    let status = "PASSED";
    let errorMessage = null;

    try {
      execResult = await executor.execute({
        workspaceDir,
        command: check.command,
        networkMode,
        timeoutMs: config.sandbox.timeoutMs,
        runId,
        signal,
      });

      if (execResult.exitCode !== 0) {
        status = "FAILED";
      }
    } catch (err) {
      const durationMs = Date.now() - startTime;
      const safeMsg = String(redact(err?.message || String(err), secrets));
      results.push({
        name: check.name,
        command: check.command,
        status: "FAILED",
        exitCode: err?.details?.exitCode ?? 1,
        durationMs,
        stdout: "",
        stderr: safeMsg,
        required: check.required,
      });

      if (check.required) {
        throw err instanceof WorkerError
          ? err
          : new WorkerError(FAILURE_CODE_BY_STEP[check.name] || ErrorCodes.SANDBOX_EXECUTION_ERROR, safeMsg, {
              cause: err,
            });
      }
      continue;
    }

    const sanitizedStdout = String(redact(execResult.stdout || "", secrets));
    const sanitizedStderr = String(redact(execResult.stderr || "", secrets));

    const record = {
      name: check.name,
      command: check.command,
      status,
      exitCode: execResult.exitCode,
      durationMs: execResult.durationMs,
      stdout: sanitizedStdout,
      stderr: sanitizedStderr,
      required: check.required,
      truncated: Boolean(execResult.truncated),
    };
    results.push(record);

    if (status === "FAILED" && check.required) {
      errorMessage = `Verification check "${check.name}" failed with exit code ${execResult.exitCode}`;
      const combinedOutput = [
        `[${check.name}] command: ${check.command}`,
        `exitCode: ${execResult.exitCode}`,
        sanitizedStdout ? `stdout:\n${sanitizedStdout}` : "",
        sanitizedStderr ? `stderr:\n${sanitizedStderr}` : "",
      ]
        .filter(Boolean)
        .join("\n\n");

      return {
        passed: false,
        checks: results,
        failedCheck: record,
        failureCode: FAILURE_CODE_BY_STEP[check.name] || ErrorCodes.SANDBOX_EXECUTION_ERROR,
        errorMessage,
        errorOutput: combinedOutput.slice(0, 16_000),
      };
    }
  }

  const allRequiredPassed = results.every((r) => !r.required || r.status === "PASSED");
  return {
    passed: allRequiredPassed,
    checks: results,
    failedCheck: null,
    failureCode: null,
    errorMessage: null,
    errorOutput: null,
  };
}
