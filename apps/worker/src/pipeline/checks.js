import { access, readFile } from "node:fs/promises";
import path from "node:path";
import { redact } from "../utils/redact.js";

async function exists(root, file) {
  try {
    await access(path.join(root, file));
    return true;
  } catch (error) {
    if (error.code === "ENOENT") return false;
    throw error;
  }
}

async function defaultInstallCommand(repositoryPath) {
  if (!(await exists(repositoryPath, "package.json"))) return null;
  if (await exists(repositoryPath, "package-lock.json")) {
    return "npm ci --ignore-scripts=false";
  }
  if (await exists(repositoryPath, "pnpm-lock.yaml")) {
    return "corepack pnpm install --frozen-lockfile";
  }
  if (await exists(repositoryPath, "yarn.lock")) {
    return "corepack yarn install --frozen-lockfile";
  }
  return "npm install --ignore-scripts=false";
}

export async function getCheckCommands(repositoryPath, project = {}) {
  const configured = project.checks || {};
  const packageFile = await exists(repositoryPath, "package.json");
  let defaults = {};
  if (packageFile) {
    const packageJson = JSON.parse(
      await readFile(path.join(repositoryPath, "package.json"), "utf8"),
    );
    const scripts = packageJson.scripts || {};
    defaults = {
      lint: scripts.lint ? "npm run lint" : null,
      test: scripts.test ? "npm test" : null,
      build: scripts.build ? "npm run build" : null,
    };
  }
  const install =
    configured.install ?? (await defaultInstallCommand(repositoryPath));
  return [
    ["install", install],
    ["lint", configured.lint ?? defaults.lint],
    ["test", configured.test ?? defaults.test],
    ["build", configured.build ?? defaults.build],
  ]
    .filter(
      ([, command]) =>
        command !== null && command !== undefined && command !== "",
    )
    .map(([name, command]) => {
      if (typeof command !== "string" || command.length > 2000) {
        throw new Error(`Invalid ${name} verification command`);
      }
      return { name, command };
    });
}

export async function runChecks({
  repositoryPath,
  project,
  execute,
  logger,
  ensureActive = async () => {},
}) {
  const commands = await getCheckCommands(repositoryPath, project);
  if (!commands.some(({ name }) => ["lint", "test", "build"].includes(name))) {
    const message =
      "No lint, test, or build verification command is configured";
    await logger("VERIFY_CODE", message, {}, "error");
    return {
      passed: false,
      needsHuman: true,
      results: [
        {
          step: "configuration",
          command: "",
          stdout: "",
          stderr: message,
          exitCode: 1,
          durationMs: 0,
          timedOut: false,
        },
      ],
      errorOutput: message,
    };
  }
  const results = [];
  for (const { name, command } of commands) {
    await ensureActive();
    const result = await execute(repositoryPath, command);
    const normalized = {
      step: name,
      command: redact(command),
      stdout: redact(result.stdout).slice(0, 100000),
      stderr: redact(result.stderr).slice(0, 100000),
      exitCode: result.exitCode,
      durationMs: result.durationMs,
      timedOut: Boolean(result.timedOut),
    };
    results.push(normalized);
    await logger(
      "VERIFY_CODE",
      `${name} ${result.exitCode === 0 ? "passed" : "failed"}`,
      {
        command,
        exitCode: result.exitCode,
        durationMs: result.durationMs,
        timedOut: normalized.timedOut,
        stdout: normalized.stdout.slice(-4000),
        stderr: normalized.stderr.slice(-4000),
      },
      result.exitCode === 0 ? "info" : "error",
    );
    if (result.exitCode !== 0) break;
  }

  const failed = results.find((result) => result.exitCode !== 0);
  const errorOutput = failed
    ? [
        `Command: ${failed.command}`,
        `Exit code: ${failed.exitCode}`,
        failed.stdout,
        failed.stderr,
      ]
        .filter(Boolean)
        .join("\n")
        .slice(-12000)
    : "";
  return { passed: !failed, results, errorOutput };
}
