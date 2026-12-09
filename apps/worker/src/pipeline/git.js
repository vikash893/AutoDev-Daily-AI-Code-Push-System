import { readFile } from "node:fs/promises";
import path from "node:path";
import { simpleGit } from "simple-git";
import { assertRepositoryAllowed } from "./clone.js";
import { assertNoSecrets } from "../safety/secretScan.js";
import { redact } from "../utils/redact.js";

function slug(value) {
  return String(value || "task")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 60);
}

export function getBranchName(task) {
  const identifier = redact(task.identifier || task.key || task.id)
    .replace(/[^A-Za-z0-9-]/g, "-")
    .replace(/-+/g, "-");
  return `autodev/${identifier}-${slug(redact(task.title))}`;
}

function authenticatedGit(repositoryPath, token) {
  if (!token)
    throw new Error("GITHUB_TOKEN is required to push a pull request branch");
  const auth = Buffer.from(`x-access-token:${token}`).toString("base64");
  return simpleGit({ baseDir: repositoryPath }).env({
    GIT_CONFIG_COUNT: "1",
    GIT_CONFIG_KEY_0: "http.https://github.com/.extraheader",
    GIT_CONFIG_VALUE_0: `AUTHORIZATION: basic ${auth}`,
  });
}

async function readChangedFiles(repositoryPath, files) {
  const result = {};
  for (const file of files) {
    result[file] = await readFile(
      path.join(repositoryPath, ...file.split("/")),
      "utf8",
    );
  }
  return result;
}

export async function publishBranch({
  repositoryPath,
  project,
  task,
  files,
  githubToken,
  allowlist,
  logger,
  ensureActive = async () => {},
}) {
  const repositoryUrl = project.repositoryUrl || project.repository?.url;
  assertRepositoryAllowed(repositoryUrl, allowlist);
  if (!files.length) throw new Error("Refusing to publish an empty patch");
  assertNoSecrets(await readChangedFiles(repositoryPath, files));

  const git = authenticatedGit(repositoryPath, githubToken);
  const baseBranch =
    project.defaultBranch || project.repository?.defaultBranch || "main";
  const branch = getBranchName(task);
  await ensureActive();
  if (branch === baseBranch || branch === "main" || branch === "master") {
    throw new Error("Refusing to push directly to a protected base branch");
  }
  await git.checkoutLocalBranch(branch);
  await git.add(files);
  const staged = (await git.diff(["--cached", "--name-only"]))
    .split(/\r?\n/)
    .filter(Boolean)
    .sort();
  const expected = [...new Set(files)].sort();
  if (JSON.stringify(staged) !== JSON.stringify(expected)) {
    throw new Error("Staged files differ from the validated patch file list");
  }
  const status = await git.status();
  if (!status.staged.length)
    throw new Error("Refusing to publish a commit with no staged changes");

  await ensureActive();
  await git.addConfig("user.name", "AutoDev");
  await git.addConfig("user.email", "autodev[bot]@users.noreply.github.com");
  await git.commit(redact(`AutoDev: ${task.title}`));
  await logger("PUSH_TO_GITHUB", "Pushing task branch", {
    branch,
    fileCount: staged.length,
  });
  await ensureActive();
  await git.push(["--set-upstream", "origin", branch]);
  return { branch, baseBranch, files: staged };
}
