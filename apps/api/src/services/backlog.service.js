import { z } from "zod";
import { ValidationError } from "@autodev/shared";
import { generateBacklogWithAi } from "./aiClient.service.js";
import { logActivity } from "./audit.service.js";
import {
  deliverChangesToGitHub,
  getOwnedRepository,
  getRepositoryFileContent,
  getRepositoryTree,
} from "./github.service.js";

export const backlogTaskSchema = z.object({
  id: z.string().trim().min(1, "Task id is required").max(40),
  title: z.string().trim().min(2, "Task title is required").max(200),
  description: z.string().trim().min(4, "Task description is required").max(5000),
  acceptance: z.array(z.string().trim().min(1)).optional().default([]),
  priority: z.coerce.number().int().min(1).max(10).default(1),
  dependsOn: z.array(z.string().trim().min(1)).optional().default([]),
  filesHint: z.array(z.string().trim().min(1)).optional().default([]),
  status: z
    .enum(["TODO", "IN_PROGRESS", "IN_REVIEW", "DONE", "NEEDS_HUMAN", "BLOCKED"])
    .default("TODO"),
  prNumber: z.number().int().positive().nullable().optional(),
  branch: z.string().optional(),
});

export const backlogDocumentSchema = z.object({
  project: z.string().trim().min(1).max(120),
  conventions: z.string().trim().max(2000).optional().default(""),
  tasks: z.array(backlogTaskSchema).max(100),
});

export function validateBacklogAndCycles(rawBacklog) {
  const parsed = backlogDocumentSchema.parse(rawBacklog);
  const byId = new Map();

  for (const t of parsed.tasks) {
    if (byId.has(t.id)) {
      throw new ValidationError(`Duplicate task id "${t.id}" in tasks.json`);
    }
    byId.set(t.id, t);
  }

  for (const t of parsed.tasks) {
    for (const dep of t.dependsOn) {
      if (!byId.has(dep)) {
        throw new ValidationError(
          `Task "${t.id}" depends on unknown task "${dep}"`,
        );
      }
      if (dep === t.id) {
        throw new ValidationError(`Dependency cycle detected: ${t.id} -> ${t.id}`);
      }
    }
  }

  // DFS cycle detection returning the exact cycle path
  const state = new Map(); // 0 = unvisited, 1 = visiting, 2 = done
  const stack = [];

  const dfs = (id) => {
    state.set(id, 1);
    stack.push(id);
    const task = byId.get(id);
    for (const dep of task.dependsOn) {
      const depState = state.get(dep) || 0;
      if (depState === 1) {
        const idx = stack.indexOf(dep);
        const cycle = [...stack.slice(idx), dep].join(" -> ");
        throw new ValidationError(`Dependency cycle detected in tasks.json: ${cycle}`);
      }
      if (depState === 0) {
        dfs(dep);
      }
    }
    stack.pop();
    state.set(id, 2);
  };

  for (const t of parsed.tasks) {
    if ((state.get(t.id) || 0) === 0) {
      dfs(t.id);
    }
  }

  return parsed;
}

export function computeTaskEligibility(backlog) {
  const tasks = backlog?.tasks || [];
  const statusMap = new Map(tasks.map((t) => [t.id, t.status]));

  return tasks.map((t) => {
    const unmetDeps = (t.dependsOn || []).filter(
      (dep) => statusMap.get(dep) !== "DONE",
    );
    let reason = "";
    if (t.status !== "TODO") {
      reason = `Status is ${t.status}`;
    } else if (unmetDeps.length > 0) {
      reason = `Waiting on dependencies: ${unmetDeps.join(", ")}`;
    }
    return {
      ...t,
      eligible: t.status === "TODO" && unmetDeps.length === 0,
      ineligibleReason: reason,
    };
  });
}

export async function getRepositoryBacklog(userId, repositoryId, branchOverride) {
  const repo = await getOwnedRepository(userId, repositoryId);
  const branch = branchOverride || repo.selectedBranch || repo.defaultBranch || "main";

  try {
    const file = await getRepositoryFileContent(userId, repo._id, "tasks.json", branch);
    if (file?.type === "file" && file.content) {
      const parsedJson = JSON.parse(file.content);
      const validated = validateBacklogAndCycles(parsedJson);
      repo.tasksBacklog = validated;
      await repo.save();
      return {
        source: "github",
        branch,
        sha: file.sha,
        backlog: validated,
        tasksWithEligibility: computeTaskEligibility(validated),
      };
    }
  } catch (error) {
    if (error instanceof ValidationError) {
      throw error;
    }
    // 404 or missing tasks.json in GitHub falls back to stored backlog or clean template
  }

  const fallback = repo.tasksBacklog || {
    project: repo.name,
    conventions: `${repo.language || "JavaScript"} project on ${branch}`,
    tasks: [],
  };
  return {
    source: repo.tasksBacklog ? "database" : "template",
    branch,
    sha: "",
    backlog: fallback,
    tasksWithEligibility: computeTaskEligibility(fallback),
  };
}

export async function generateRepositoryBacklog({
  userId,
  repositoryId,
  description,
  branch,
  maxTasks = 6,
}) {
  const repo = await getOwnedRepository(userId, repositoryId);
  const targetBranch = branch || repo.selectedBranch || repo.defaultBranch || "main";

  let repoPaths = [];
  let conventions = "";
  try {
    const tree = await getRepositoryTree(userId, repo._id, targetBranch);
    repoPaths = (tree.tree || [])
      .filter((item) => item.type === "blob")
      .map((item) => item.path);
    if (repoPaths.includes("package.json")) {
      const pkg = await getRepositoryFileContent(
        userId,
        repo._id,
        "package.json",
        targetBranch,
      );
      conventions = pkg?.content?.slice(0, 1500) || "";
    }
  } catch {
    // Empty repo or offline fallback
  }

  const aiResult = await generateBacklogWithAi({
    userId,
    payload: {
      description,
      repository: {
        name: repo.name,
        fullName: repo.fullName,
        language: repo.language,
      },
      repoTree: repoPaths,
      conventions,
      maxTasks,
    },
  });

  const validated = validateBacklogAndCycles(aiResult.backlog);
  return {
    backlog: validated,
    tasksWithEligibility: computeTaskEligibility(validated),
    meta: aiResult.meta,
  };
}

export async function saveRepositoryBacklog({
  userId,
  repositoryId,
  backlog,
  branch,
  commitToGitHub = false,
  targetBranch = "",
  commitMessage = "chore(autodev): update tasks.json backlog",
  ipAddress = "",
}) {
  const repo = await getOwnedRepository(userId, repositoryId);
  const validated = validateBacklogAndCycles(backlog);

  repo.tasksBacklog = validated;
  await repo.save();

  let delivery = null;
  if (commitToGitHub) {
    const baseBranch = branch || repo.selectedBranch || repo.defaultBranch || "main";
    const destinationBranch =
      targetBranch.trim() || `autodev/tasks-backlog-${Date.now().toString().slice(-5)}`;
    const content = `${JSON.stringify(validated, null, 2)}\n`;

    let existingSha = "";
    try {
      const existing = await getRepositoryFileContent(
        userId,
        repo._id,
        "tasks.json",
        baseBranch,
      );
      existingSha = existing?.sha || "";
    } catch {
      // tasks.json doesn't exist yet
    }

    delivery = await deliverChangesToGitHub({
      userId,
      repository: repo,
      task: { title: "Update tasks.json backlog" },
      execution: {
        _id: "backlog-sync",
        baseBranch,
        finalSummary: {
          commitMessage,
          prTitle: "chore(autodev): update tasks.json backlog",
          explanation: `Updated tasks.json with ${validated.tasks.length} validated task(s).`,
        },
      },
      generatedChange: {
        summary: "Sync tasks.json backlog",
        files: [
          {
            path: "tasks.json",
            action: existingSha ? "modify" : "create",
            newContent: content,
            originalBlobSha: existingSha,
            additions: content.split("\n").length,
            deletions: 0,
          },
        ],
      },
      options: {
        mode: "draft_pr",
        targetBranch: destinationBranch,
        baseBranch,
        commitMessage,
        prTitle: "chore(autodev): update tasks.json backlog",
      },
    });
  }

  await logActivity({
    userId,
    action: "BACKLOG_SAVED",
    category: "repository",
    entityType: "repository",
    entityId: repo._id,
    description: `Saved tasks.json (${validated.tasks.length} tasks) for ${repo.fullName}`,
    ipAddress,
  });

  return {
    backlog: validated,
    tasksWithEligibility: computeTaskEligibility(validated),
    delivery,
  };
}
