import { mkdtemp, mkdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { simpleGit } from "simple-git";

const GITHUB_HOST = "github.com";

export function parseGitHubRepository(repositoryUrl) {
  let url;
  try {
    url = new URL(repositoryUrl);
  } catch {
    throw new Error("Project repository URL is invalid");
  }
  if (
    url.protocol !== "https:" ||
    url.hostname.toLowerCase() !== GITHUB_HOST ||
    url.port ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  ) {
    throw new Error(
      "Only credential-free HTTPS GitHub repository URLs are allowed",
    );
  }
  const match = url.pathname.match(/^\/([^/]+)\/([^/]+?)(?:\.git)?\/?$/);
  if (!match)
    throw new Error(
      "Repository URL must identify a GitHub owner and repository",
    );
  return `${match[1]}/${match[2]}`.toLowerCase();
}

export function assertRepositoryAllowed(repositoryUrl, allowlist) {
  const repository = parseGitHubRepository(repositoryUrl);
  if (!allowlist?.includes(repository)) {
    throw new Error(
      `Repository ${repository} is not in GITHUB_REPOSITORY_ALLOWLIST`,
    );
  }
  return repository;
}

function gitWithToken(baseDir, token) {
  const git = simpleGit({ baseDir });
  if (!token) return git;
  const auth = Buffer.from(`x-access-token:${token}`).toString("base64");
  return git.env({
    GIT_CONFIG_COUNT: "1",
    GIT_CONFIG_KEY_0: `http.https://${GITHUB_HOST}/.extraheader`,
    GIT_CONFIG_VALUE_0: `AUTHORIZATION: basic ${auth}`,
  });
}

export async function cloneRepository(project, options = {}) {
  const repositoryUrl = project.repositoryUrl || project.repository?.url;
  assertRepositoryAllowed(repositoryUrl, options.allowlist);
  const root = options.root || os.tmpdir();
  await mkdir(root, { recursive: true });
  const workspace = await mkdtemp(path.join(root, "autodev-"));
  const repositoryPath = path.join(workspace, "repo");
  const branch =
    project.defaultBranch || project.repository?.defaultBranch || "main";

  try {
    const git = gitWithToken(workspace, options.token);
    await git.clone(repositoryUrl, repositoryPath, [
      "--depth",
      "1",
      "--single-branch",
      "--branch",
      branch,
    ]);
    const repositoryGit = gitWithToken(repositoryPath, options.token);
    await repositoryGit.fetch("origin", branch, ["--depth=1"]);
    await repositoryGit.checkout(["-B", branch, `origin/${branch}`]);
    return {
      workspace,
      repositoryPath,
      baseBranch: branch,
      git: repositoryGit,
      cleanup: () => rm(workspace, { recursive: true, force: true }),
    };
  } catch (error) {
    await rm(workspace, { recursive: true, force: true });
    throw error;
  }
}
