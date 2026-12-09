import { randomUUID } from "node:crypto";
import path from "node:path";
import {
  computeUnifiedDiff,
  NotFoundError,
  sha256Hex,
  ValidationError,
} from "@autodev/shared";
import {
  AgentRun,
  CodeReview,
  GeneratedChange,
  getPlatformConfig,
  Repository,
  Task,
  TaskExecution,
  TaskRepository,
  TestResult,
} from "../models/index.js";
import { redactText, scanFilesForSecrets } from "../utils/redact.js";
import { runTrackedAgentCall } from "./aiClient.service.js";
import { createNotification, logActivity } from "./audit.service.js";
import {
  acquireDistributedLock,
  invalidateUserCaches,
} from "./cache.service.js";
import {
  deliverChangesToGitHub,
  getRepositoryFileContent,
  getRepositoryTree,
} from "./github.service.js";
import { runSandboxedVerification } from "./sandbox.service.js";

const IGNORED_TREE_PREFIXES = [
  "node_modules/",
  "dist/",
  "build/",
  ".next/",
  "vendor/",
  "coverage/",
  ".git/",
];
const SECRET_FILE_REGEX =
  /(^|\/)(?:\.env(?:\..*)?|\.npmrc|\.pypirc|\.netrc|.*(?:secret|credential|private[-_]?key).*)$/i;
const SOURCE_FILE_REGEX =
  /\.(?:js|jsx|mjs|cjs|ts|tsx|json|md|css|scss|html|py|go|rs|java|rb|php|vue|svelte|yml|yaml|sql|sh)$/i;

function slugifyBranchSegment(text) {
  return String(text || "task")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 42);
}

export function buildProposedBranchName(task, executionId) {
  const shortId = String(executionId || task._id || "").slice(-6);
  return `autodev/${slugifyBranchSegment(task.title)}-${shortId}`;
}

async function setLiveActivity(
  executionId,
  { headline, detail = "", activeRole = "agent", activeFiles = [] },
) {
  await TaskExecution.findByIdAndUpdate(executionId, {
    $set: {
      liveActivity: {
        headline: redactText(headline),
        detail: redactText(detail),
        activeRole,
        activeFiles: activeFiles.slice(0, 20),
        updatedAt: new Date(),
      },
    },
  }).catch(() => {});
}

async function appendLog(
  executionId,
  step,
  message,
  level = "info",
  metadata = {},
) {
  await TaskExecution.findByIdAndUpdate(executionId, {
    $push: {
      logs: {
        step,
        level,
        message: redactText(message),
        metadata,
        timestamp: new Date(),
      },
    },
  });
}

async function syncParentTaskStatus(taskId) {
  const task = await Task.findById(taskId);
  if (!task) return;
  const repoLinks = await TaskRepository.find({ taskId }).lean();
  if (!repoLinks.length) return;

  const statuses = repoLinks.map((r) => r.status);
  let nextStatus = task.status;

  if (statuses.every((s) => s === "completed")) {
    nextStatus = "completed";
    task.workerStatus = "DONE";
  } else if (statuses.some((s) => s === "running" || s === "queued")) {
    nextStatus = "running";
    task.workerStatus = "IN_PROGRESS";
  } else if (statuses.some((s) => s === "awaiting_approval")) {
    nextStatus = "awaiting_approval";
  } else if (statuses.some((s) => s === "needs_human")) {
    nextStatus = "needs_human";
    task.workerStatus = "NEEDS_HUMAN";
  } else if (statuses.every((s) => s === "failed")) {
    nextStatus = "failed";
  } else if (statuses.every((s) => s === "cancelled")) {
    nextStatus = "cancelled";
  }

  task.status = nextStatus;
  await task.save();
}

function rankRepoFiles(treeEntries, promptText, fileHints = []) {
  const keywords = String(promptText || "")
    .toLowerCase()
    .split(/[^a-z0-9_./-]+/)
    .filter((word) => word.length >= 3);
  const normalizedHints = fileHints.map((h) => h.toLowerCase().replace(/^\/+/, ""));

  return treeEntries
    .filter((entry) => {
      if (entry.type !== "blob") return false;
      if (entry.size > 150_000) return false;
      if (IGNORED_TREE_PREFIXES.some((p) => entry.path.startsWith(p)))
        return false;
      if (SECRET_FILE_REGEX.test(entry.path)) return false;
      return SOURCE_FILE_REGEX.test(entry.path);
    })
    .map((entry) => {
      const lower = entry.path.toLowerCase();
      const base = path.posix.basename(lower);
      let score = 0;

      if (normalizedHints.includes(lower)) score += 1000;
      if (lower === "package.json" || lower === "readme.md") score += 600;
      if (
        [
          "tsconfig.json",
          "vite.config.js",
          "vite.config.ts",
          "next.config.js",
          "eslint.config.js",
          "pyproject.toml",
          "requirements.txt",
        ].includes(base)
      ) {
        score += 450;
      }
      for (const kw of keywords) {
        if (lower.includes(kw)) score += 140;
      }
      if (lower.startsWith("src/") || lower.startsWith("app/")) score += 80;
      return { ...entry, score };
    })
    .sort((a, b) => b.score - a.score || a.path.localeCompare(b.path));
}

function applyOperationsInMemory(patch, existingFilesMap, limits = {}) {
  const seen = new Set();
  const changedFiles = [];
  let totalAdditions = 0;
  let totalDeletions = 0;
  const maxFiles = limits.maxFilesPerRun || 20;
  const maxLines = limits.maxLinesPerRun || 2000;
  const forbiddenPaths = Array.isArray(limits.forbiddenPaths)
    ? limits.forbiddenPaths
    : [".env", ".github/workflows/", ".git/", "node_modules/"];

  for (const op of patch.operations) {
    const cleanPath = String(op.path || "")
      .trim()
      .replace(/^\/+/, "");
    if (!cleanPath || cleanPath.includes("..") || cleanPath.includes("\\")) {
      throw new ValidationError(`Unsafe file path in generated patch: ${op.path}`);
    }
    const lowerPath = cleanPath.toLowerCase();
    if (
      SECRET_FILE_REGEX.test(cleanPath) ||
      forbiddenPaths.some((fp) => {
        const norm = String(fp || "").toLowerCase().replace(/^\/+/, "");
        return norm && (lowerPath === norm || lowerPath.startsWith(norm));
      })
    ) {
      throw new ValidationError(
        `Patch targeted forbidden or protected path: ${cleanPath}`,
      );
    }
    if (seen.has(cleanPath)) {
      throw new ValidationError(
        `Patch emitted duplicate operations for file: ${cleanPath}`,
      );
    }
    seen.add(cleanPath);

    const existing = existingFilesMap.get(cleanPath) || null;
    let newContent = "";
    let effectiveAction = op.action;

    if (op.action === "create") {
      if (existing) {
        // Gracefully treat create on an already-fetched file as replace if content changed
        effectiveAction = "modify";
      }
      newContent = op.content;
    } else if (op.action === "replace") {
      if (existing && op.expectedHash) {
        const actualHash = existing.sha256 || sha256Hex(existing.content);
        if (actualHash !== op.expectedHash.toLowerCase()) {
          throw new ValidationError(
            `File hash mismatch on "${cleanPath}": repository file changed since analysis.`,
          );
        }
      }
      effectiveAction = existing ? "modify" : "create";
      newContent = op.content;
    } else if (op.action === "edit") {
      if (!existing) {
        throw new ValidationError(
          `Cannot apply "edit" to "${cleanPath}" because the file does not exist in context.`,
        );
      }
      const matches = existing.content.split(op.search).length - 1;
      if (matches === 0) {
        throw new ValidationError(
          `Edit search snippet was not found verbatim in "${cleanPath}".`,
        );
      }
      if (matches > 1) {
        throw new ValidationError(
          `Edit search snippet matched ${matches} places in "${cleanPath}" (must be unique).`,
        );
      }
      effectiveAction = "modify";
      newContent = existing.content.replace(op.search, op.replace);
    } else {
      throw new ValidationError(`Unsupported patch operation: ${op.action}`);
    }

    if (existing && existing.content === newContent) {
      continue;
    }

    const { diff, additions, deletions } = computeUnifiedDiff(
      cleanPath,
      existing ? existing.content : null,
      newContent,
    );

    totalAdditions += additions;
    totalDeletions += deletions;

    changedFiles.push({
      path: cleanPath,
      action: effectiveAction,
      originalContent: existing ? existing.content : null,
      newContent,
      originalBlobSha: existing?.sha || "",
      originalSha256: existing?.sha256 || "",
      diff,
      additions,
      deletions,
    });
  }

  if (!changedFiles.length) {
    throw new ValidationError(
      "AI generated a patch with zero effective file changes.",
    );
  }

  if (changedFiles.length > maxFiles) {
    throw new ValidationError(
      `Change exceeds limit: ${changedFiles.length} files modified (max ${maxFiles}). Human review required.`,
    );
  }
  if (totalAdditions + totalDeletions > maxLines) {
    throw new ValidationError(
      `Change exceeds limit: ${totalAdditions + totalDeletions} changed lines (max ${maxLines}). Human review required.`,
    );
  }

  const secretFindings = scanFilesForSecrets(
    Object.fromEntries(changedFiles.map((f) => [f.path, f.newContent])),
  );
  if (secretFindings.length) {
    throw new ValidationError(
      `Secret scanner blocked generated credentials in: ${secretFindings.map((s) => s.file).join(", ")}`,
    );
  }

  return {
    changedFiles,
    totalAdditions,
    totalDeletions,
  };
}

export async function executeAutonomousPipeline(executionId) {
  const startedAt = Date.now();
  const execution = await TaskExecution.findById(executionId);
  if (!execution) return null;
  if (execution.status === "cancelled") return execution;

  const [task, taskRepo, repository] = await Promise.all([
    Task.findById(execution.taskId),
    TaskRepository.findById(execution.taskRepositoryId),
    Repository.findById(execution.repositoryId),
  ]);

  if (!task || !taskRepo || !repository) {
    execution.status = "failed";
    execution.error = {
      code: "MISSING_CONTEXT",
      message: "Task or repository record was deleted before execution started.",
      step: "TASK_ANALYSIS",
    };
    execution.completedAt = new Date();
    await execution.save();
    return execution;
  }

  const platformConfig = await getPlatformConfig().catch(() => null);
  if (platformConfig?.globalPaused || repository.active === false) {
    execution.status = "cancelled";
    execution.error = {
      code: "KILL_SWITCH_ACTIVE",
      message: platformConfig?.globalPaused
        ? `Platform execution paused by administrator${platformConfig.pausedReason ? `: ${platformConfig.pausedReason}` : "."}`
        : `Repository "${repository.fullName}" is currently paused.`,
      step: "TASK_ANALYSIS",
    };
    execution.completedAt = new Date();
    await execution.save();
    taskRepo.status = "cancelled";
    await taskRepo.save();
    await syncParentTaskStatus(task._id);
    return execution;
  }

  const baseBranch =
    execution.baseBranch ||
    taskRepo.baseBranch ||
    repository.selectedBranch ||
    repository.defaultBranch ||
    "main";
  const proposedBranch =
    execution.proposedBranch ||
    taskRepo.workingBranch ||
    task.proposedBranchName ||
    buildProposedBranchName(task, execution._id);

  const effectivePrompt = [
    execution.effectivePrompt || task.prompt,
    taskRepo.subtaskPrompt
      ? `\nRepository-Specific Instructions (${repository.fullName}):\n${taskRepo.subtaskPrompt}`
      : "",
    execution.scheduleStageTitle
      ? `\nScheduled Milestone: ${execution.scheduleStageTitle}`
      : "",
  ]
    .filter(Boolean)
    .join("\n");

  try {
    // Mark Running
    execution.status = "analyzing";
    execution.currentStep = "TASK_ANALYSIS";
    execution.startedAt = new Date();
    execution.baseBranch = baseBranch;
    execution.proposedBranch = proposedBranch;
    await execution.save();

    taskRepo.status = "running";
    taskRepo.latestExecutionId = execution._id;
    taskRepo.workingBranch = proposedBranch;
    await taskRepo.save();
    await syncParentTaskStatus(task._id);

    // STEP 1: TASK ANALYSIS
    await setLiveActivity(execution._id, {
      headline: `Analyzing "${task.title}" requirements`,
      detail: `Preparing repository context on ${repository.fullName} (branch: ${baseBranch})`,
      activeRole: "analyzer",
      activeFiles: task.fileHints || [],
    });
    await appendLog(
      execution._id,
      "TASK_ANALYSIS",
      `Starting autonomous analysis for "${task.title}" on ${repository.fullName} (base: ${baseBranch})`,
    );

    // STEP 2: REPOSITORY ANALYSIS
    execution.currentStep = "REPO_ANALYSIS";
    await execution.save();
    await setLiveActivity(execution._id, {
      headline: `Scanning ${repository.fullName} repository tree`,
      detail: `Fetching directory tree and ranking task-relevant source files on "${baseBranch}"`,
      activeRole: "analyzer",
      activeFiles: [],
    });
    await appendLog(
      execution._id,
      "REPO_ANALYSIS",
      `Inspecting GitHub repository tree and existing files on branch "${baseBranch}"`,
    );

    const treeData = await getRepositoryTree(
      execution.userId,
      repository._id,
      baseBranch,
    );
    execution.baseCommitSha = treeData.commitSha || "";
    await execution.save();

    const repoPaths = treeData.tree
      .filter((item) => item.type === "blob")
      .map((item) => item.path);

    const rankedCandidates = rankRepoFiles(
      treeData.tree,
      `${task.title} ${effectivePrompt}`,
      task.fileHints || [],
    ).slice(0, 14);

    await setLiveActivity(execution._id, {
      headline: `Reading ${rankedCandidates.length} repository files`,
      detail: `Inspecting existing architecture, imports, and dependencies across ${repoPaths.length} files`,
      activeRole: "analyzer",
      activeFiles: rankedCandidates.map((c) => c.path),
    });

    const existingFilesMap = new Map();
    for (const candidate of rankedCandidates) {
      try {
        const fileData = await getRepositoryFileContent(
          execution.userId,
          repository._id,
          candidate.path,
          baseBranch,
        );
        if (fileData.type === "file") {
          existingFilesMap.set(fileData.path, fileData);
        }
      } catch {
        // Skip unreadable binary or missing entries
      }
    }

    let dependencies = {};
    if (existingFilesMap.has("package.json")) {
      try {
        const pkg = JSON.parse(existingFilesMap.get("package.json").content);
        dependencies = {
          ...(pkg.dependencies || {}),
          ...(pkg.devDependencies || {}),
        };
      } catch {
        dependencies = {};
      }
    }

    const conventions = [
      existingFilesMap.get("eslint.config.js")?.content,
      existingFilesMap.get(".prettierrc")?.content,
      existingFilesMap.get("AGENTS.md")?.content,
    ]
      .filter(Boolean)
      .join("\n\n")
      .slice(0, 3000);

    const contextFilesList = () =>
      Array.from(existingFilesMap.values()).map((f) => ({
        path: f.path,
        content: f.content,
        sha256: f.sha256,
      }));

    const loadedFileNames = Array.from(existingFilesMap.keys());
    const depNames = Object.keys(dependencies).slice(0, 20);
    await appendLog(
      execution._id,
      "REPO_ANALYSIS",
      `Loaded ${existingFilesMap.size} context file(s) across ${repoPaths.length} total files. Asking Gemini Architect to design the implementation plan...`,
      "info",
      {
        filesRead: loadedFileNames,
        dependenciesDetected: depNames,
      },
    );
    await setLiveActivity(execution._id, {
      headline: "Gemini Architect is designing implementation plan...",
      detail: `Analyzing ${existingFilesMap.size} files and breaking task into focused subtasks`,
      activeRole: "analyzer",
      activeFiles: loadedFileNames,
    });

    const analysisResult = await runTrackedAgentCall({
      executionId: execution._id,
      taskId: task._id,
      repositoryId: repository._id,
      userId: execution.userId,
      agentRole: "analyzer",
      attempt: 1,
      endpointPath: "/api/v1/ai/analyze-task",
      payload: {
        task: {
          id: String(task._id),
          title: task.title,
          prompt: effectivePrompt,
          constraints: task.constraints || "",
        },
        repository: {
          fullName: repository.fullName,
          language: repository.language,
          defaultBranch: repository.defaultBranch,
          targetBranch: baseBranch,
          description: repository.description,
        },
        repoTree: repoPaths,
        contextFiles: contextFilesList(),
        dependencies,
        conventions,
      },
    });

    execution.implementationPlan = analysisResult.plan;
    await execution.save();

    const plannedFilePaths = (analysisResult.plan.affectedFiles || []).map(
      (f) => f.path,
    );
    await appendLog(
      execution._id,
      "TASK_ANALYSIS",
      `Implementation plan ready: ${analysisResult.plan.subtasks.length} subtask(s), ${plannedFilePaths.length} target file(s).`,
      "success",
      {
        detectedStack: analysisResult.plan.detectedStack,
        plannedFiles: analysisResult.plan.affectedFiles,
        subtasks: analysisResult.plan.subtasks.map((s) => s.title),
      },
    );

    // Load any planned existing files that weren't in the initial top-14 sample!
    const existingSet = new Set(repoPaths);
    for (const target of analysisResult.plan.affectedFiles || []) {
      const cleanPath = String(target.path || "").replace(/^\/+/, "");
      if (
        cleanPath &&
        existingSet.has(cleanPath) &&
        !existingFilesMap.has(cleanPath) &&
        !SECRET_FILE_REGEX.test(cleanPath) &&
        existingFilesMap.size < 24
      ) {
        try {
          const extraFile = await getRepositoryFileContent(
            execution.userId,
            repository._id,
            cleanPath,
            baseBranch,
          );
          if (extraFile.type === "file") {
            existingFilesMap.set(extraFile.path, extraFile);
          }
        } catch {
          // Ignore if unreadable
        }
      }
    }

    // Plan-Only execution mode stops cleanly here for user inspection
    if (task.executionMode === "plan_only") {
      execution.status = "awaiting_approval";
      execution.currentStep = "FINAL_REVIEW";
      execution.finalSummary = {
        commitMessage: `docs(plan): ${task.title}`,
        prTitle: `Plan: ${task.title}`,
        explanation: analysisResult.plan.summary,
        highlights: analysisResult.plan.implementationSteps,
      };
      execution.completedAt = new Date();
      execution.durationMs = Date.now() - startedAt;
      await persistExecutionCostAndTokens(execution, platformConfig);
      await execution.save();

      taskRepo.status = "awaiting_approval";
      taskRepo.deliveryStatus = "ready_for_review";
      await taskRepo.save();
      await syncParentTaskStatus(task._id);
      return execution;
    }

    // STEPS 3, 4, 5, 6: CODE GENERATION -> INDEPENDENT REVIEW -> SANDBOX TESTING -> AUTO-FIX LOOP
    const maxRetries = Math.min(3, Math.max(0, execution.maxRetries ?? task.maxRetries ?? 2));
    let previousPatch = null;
    let lastReview = null;
    let lastTestResult = null;
    let winningChangeDoc = null;
    let errorOutput = "";
    let passedAllChecks = false;

    for (let attempt = 1; attempt <= maxRetries + 1; attempt += 1) {
      const refreshedExec = await TaskExecution.findById(execution._id)
        .select("status")
        .lean();
      if (refreshedExec?.status === "cancelled") {
        throw Object.assign(new Error("Execution cancelled by user"), {
          code: "EXECUTION_CANCELLED",
        });
      }

      execution.attemptCount = attempt;
      execution.status = attempt === 1 ? "generating" : "fixing";
      execution.currentStep = attempt === 1 ? "CODE_GENERATION" : "AUTO_FIX";
      await execution.save();

      await setLiveActivity(execution._id, {
        headline:
          attempt === 1
            ? `Gemini Engineer is writing code for ${plannedFilePaths.length || "target"} file(s)...`
            : `Gemini Fixer is rewriting code (Attempt ${attempt}/${maxRetries + 1})...`,
        detail:
          attempt === 1
            ? `Implementing ${analysisResult.plan.subtasks.map((s) => s.title).join(", ")}`
            : `Addressing review & sandbox verification errors: ${errorOutput.slice(0, 180)}`,
        activeRole: attempt === 1 ? "coder" : "fixer",
        activeFiles: plannedFilePaths,
      });

      await appendLog(
        execution._id,
        attempt === 1 ? "CODE_GENERATION" : "AUTO_FIX",
        attempt === 1
          ? `Gemini AI engineer is writing code changes across ${plannedFilePaths.join(", ") || "target files"}...`
          : `Auto-fix attempt ${attempt - 1} of ${maxRetries}: sending review & verification feedback to Gemini...`,
        "info",
        attempt > 1 ? { errorFeedback: errorOutput.slice(0, 1200) } : { plannedFiles: plannedFilePaths },
      );

      let appliedResult = null;
      let currentPatch = null;

      try {
        const genResponse = await runTrackedAgentCall({
          executionId: execution._id,
          taskId: task._id,
          repositoryId: repository._id,
          userId: execution.userId,
          agentRole: attempt === 1 ? "coder" : "fixer",
          attempt,
          endpointPath: "/api/v1/ai/generate-code",
          payload: {
            runId: String(execution._id),
            task: {
              id: String(task._id),
              title: task.title,
              prompt: effectivePrompt,
              constraints: task.constraints || "",
            },
            implementationPlan: analysisResult.plan,
            conventions,
            repoTree: repoPaths,
            contextFiles: contextFilesList(),
            previousPatch,
            reviewFeedback: lastReview,
            errorOutput,
            attempt,
          },
        });

        currentPatch = genResponse.patch;
        appliedResult = applyOperationsInMemory(currentPatch, existingFilesMap, {
          maxFilesPerRun: platformConfig?.maxFilesPerRun,
          maxLinesPerRun: platformConfig?.maxLinesPerRun,
          forbiddenPaths: platformConfig?.forbiddenPaths,
        });
      } catch (patchErr) {
        errorOutput = `Patch validation/application error: ${patchErr.message}`;
        await appendLog(
          execution._id,
          attempt === 1 ? "CODE_GENERATION" : "AUTO_FIX",
          errorOutput,
          "warn",
        );
        if (attempt <= maxRetries) {
          continue;
        }
        throw patchErr;
      }

      const changeDoc = await GeneratedChange.create({
        executionId: execution._id,
        taskId: task._id,
        repositoryId: repository._id,
        userId: execution.userId,
        attempt,
        isFinal: false,
        summary: currentPatch.summary,
        operations: currentPatch.operations,
        files: appliedResult.changedFiles,
        totalAdditions: appliedResult.totalAdditions,
        totalDeletions: appliedResult.totalDeletions,
        secretScanPassed: true,
      });

      const writtenPaths = appliedResult.changedFiles.map((f) => f.path);
      await setLiveActivity(execution._id, {
        headline: `Wrote code for ${writtenPaths.length} file(s) (+${appliedResult.totalAdditions}/-${appliedResult.totalDeletions})`,
        detail: currentPatch.summary,
        activeRole: "coder",
        activeFiles: writtenPaths,
      });

      await appendLog(
        execution._id,
        attempt === 1 ? "CODE_GENERATION" : "AUTO_FIX",
        `Generated changes across ${appliedResult.changedFiles.length} file(s) (+${appliedResult.totalAdditions}/-${appliedResult.totalDeletions} lines): ${currentPatch.summary}`,
        "success",
        {
          attempt,
          filesWritten: appliedResult.changedFiles.map((f) => ({
            path: f.path,
            action: f.action,
            additions: f.additions,
            deletions: f.deletions,
            preview: redactText(f.newContent).slice(0, 1200),
          })),
        },
      );

      // STEP 4: INDEPENDENT CODE REVIEW
      execution.status = "reviewing";
      execution.currentStep = "CODE_REVIEW";
      await execution.save();
      await setLiveActivity(execution._id, {
        headline: `Independent AI Reviewer auditing ${writtenPaths.length} file(s)...`,
        detail: "Checking logic, security vulnerabilities, performance, conventions, and requirement coverage",
        activeRole: "reviewer",
        activeFiles: writtenPaths,
      });
      await appendLog(
        execution._id,
        "CODE_REVIEW",
        `Independent AI review agent is auditing ${writtenPaths.join(", ")}...`,
      );

      const reviewResponse = await runTrackedAgentCall({
        executionId: execution._id,
        taskId: task._id,
        repositoryId: repository._id,
        userId: execution.userId,
        agentRole: "reviewer",
        attempt,
        endpointPath: "/api/v1/ai/review-code",
        payload: {
          task: {
            title: task.title,
            prompt: effectivePrompt,
            constraints: task.constraints || "",
          },
          repositoryFullName: repository.fullName,
          conventions,
          changes: appliedResult.changedFiles.map((f) => ({
            path: f.path,
            action: f.action,
            originalContent: f.originalContent,
            newContent: f.newContent,
            diff: f.diff,
          })),
        },
      });

      const reviewData = reviewResponse.review;
      const blockingReviewIssues = (reviewData.issues || []).filter((iss) =>
        ["critical", "high"].includes(iss.severity),
      );
      const effectiveVerdict =
        reviewData.verdict === "changes_requested" &&
        blockingReviewIssues.length > 0
          ? "changes_requested"
          : "approved";

      const reviewDoc = await CodeReview.create({
        executionId: execution._id,
        taskId: task._id,
        repositoryId: repository._id,
        userId: execution.userId,
        attempt,
        verdict: effectiveVerdict,
        score: reviewData.score,
        summary: reviewData.summary,
        unnecessaryChangesDetected: reviewData.unnecessaryChangesDetected,
        categories: reviewData.categories,
        issues: reviewData.issues || [],
      });

      await appendLog(
        execution._id,
        "CODE_REVIEW",
        `Code review verdict: ${effectiveVerdict.toUpperCase()} (Score: ${reviewData.score}/100, Blocking issues: ${blockingReviewIssues.length})`,
        effectiveVerdict === "approved" ? "success" : "warn",
        {
          attempt,
          score: reviewData.score,
          verdict: effectiveVerdict,
          issues: (reviewData.issues || []).slice(0, 8),
        },
      );

      // STEP 5: ISOLATED SANDBOX TESTING
      execution.status = "testing";
      execution.currentStep = "TESTING";
      await execution.save();
      await setLiveActivity(execution._id, {
        headline: "Running isolated sandbox verification checks...",
        detail: "Executing path isolation, secret scan, syntax compilation, and static lint checks",
        activeRole: "sandbox",
        activeFiles: writtenPaths,
      });
      await appendLog(
        execution._id,
        "TESTING",
        `Running verification checks in isolated sandbox environment on ${writtenPaths.length} file(s)...`,
      );

      const sandboxResult = await runSandboxedVerification({
        files: appliedResult.changedFiles,
      });

      const testDoc = await TestResult.create({
        executionId: execution._id,
        taskId: task._id,
        repositoryId: repository._id,
        userId: execution.userId,
        attempt,
        sandboxMode: sandboxResult.sandboxMode,
        passed: sandboxResult.passed,
        checks: sandboxResult.checks,
        summary: sandboxResult.summary,
        errorOutput: sandboxResult.errorOutput,
        totalDurationMs: sandboxResult.totalDurationMs,
      });

      await appendLog(
        execution._id,
        "TESTING",
        sandboxResult.summary,
        sandboxResult.passed ? "success" : "error",
        {
          attempt,
          checks: sandboxResult.checks.map((c) => ({
            name: c.name,
            passed: c.passed,
            exitCode: c.exitCode,
            durationMs: c.durationMs,
            detail: (c.stderr || c.stdout || "").slice(0, 500),
          })),
        },
      );

      if (effectiveVerdict === "approved" && sandboxResult.passed) {
        winningChangeDoc = changeDoc;
        lastReview = reviewDoc;
        lastTestResult = testDoc;
        passedAllChecks = true;
        break;
      }

      // Prepare feedback for STEP 6: AUTOMATIC FIXING
      previousPatch = currentPatch;
      lastReview = {
        verdict: effectiveVerdict,
        summary: reviewData.summary,
        blockingIssues: blockingReviewIssues,
      };
      lastTestResult = testDoc;
      errorOutput = [
        sandboxResult.errorOutput,
        blockingReviewIssues.length
          ? `Blocking Review Issues:\n${blockingReviewIssues
              .map(
                (i) =>
                  `- [${i.severity.toUpperCase()}] ${i.file}: ${i.message} (${i.suggestion})`,
              )
              .join("\n")}`
          : "",
      ]
        .filter(Boolean)
        .join("\n\n");

      winningChangeDoc = changeDoc;
    }

    if (!passedAllChecks) {
      if (winningChangeDoc) {
        winningChangeDoc.isFinal = true;
        await winningChangeDoc.save();
      }
      execution.status = "needs_human";
      execution.currentStep = "FINAL_REVIEW";
      execution.error = {
        code: "VERIFICATION_EXHAUSTED",
        message:
          "Automated review or sandbox tests still reported issues after maximum retry attempts. Human inspection required.",
        step: "TESTING",
      };
      execution.completedAt = new Date();
      execution.durationMs = Date.now() - startedAt;
      await persistExecutionCostAndTokens(execution, platformConfig);
      await execution.save();

      taskRepo.status = "needs_human";
      taskRepo.deliveryStatus = "ready_for_review";
      await taskRepo.save();
      await syncParentTaskStatus(task._id);

      await createNotification({
        userId: execution.userId,
        type: "task_failed",
        title: `Human review needed: ${task.title}`,
        message: `Agent exhausted ${maxRetries} auto-fix retries on ${repository.fullName}. Review the latest diff and logs.`,
        link: `/tasks/${task._id}`,
      });
      return execution;
    }

    // STEP 7: FINAL REVIEW SUMMARY
    winningChangeDoc.isFinal = true;
    await winningChangeDoc.save();

    execution.currentStep = "FINAL_REVIEW";
    await appendLog(
      execution._id,
      "FINAL_REVIEW",
      "All checks passed! Preparing final change summary and diff for developer approval...",
    );

    let finalSummary = {
      commitMessage: `feat: ${task.title}`.slice(0, 72),
      prTitle: `AutoDev: ${task.title}`,
      explanation: winningChangeDoc.summary,
      highlights: winningChangeDoc.files.map(
        (f) => `${f.action.toUpperCase()} ${f.path} (+${f.additions}/-${f.deletions})`,
      ),
    };

    try {
      const sumRes = await runTrackedAgentCall({
        executionId: execution._id,
        taskId: task._id,
        repositoryId: repository._id,
        userId: execution.userId,
        agentRole: "summarizer",
        attempt: execution.attemptCount,
        endpointPath: "/api/v1/ai/summarize-delivery",
        payload: {
          task: { title: task.title, prompt: effectivePrompt },
          repositoryFullName: repository.fullName,
          changedFiles: winningChangeDoc.files.map((f) => ({
            path: f.path,
            action: f.action,
            additions: f.additions,
            deletions: f.deletions,
          })),
          reviewSummary: lastReview?.summary || "",
          reviewScore: lastReview?.score ?? 100,
          testsPassed: Boolean(lastTestResult?.passed),
        },
      });
      finalSummary = sumRes.summary;
    } catch {
      // Keep clean fallback summary if optional summarizer call hiccups
    }

    execution.status = "awaiting_approval";
    execution.finalSummary = finalSummary;
    execution.liveActivity = {
      headline: "Verified and ready for your review & GitHub delivery",
      detail: `Passed independent review (${lastReview?.score ?? 100}/100) and isolated sandbox tests across ${winningChangeDoc.files.length} file(s).`,
      activeRole: "approval",
      activeFiles: winningChangeDoc.files.map((f) => f.path),
      updatedAt: new Date(),
    };
    execution.completedAt = new Date();
    execution.durationMs = Date.now() - startedAt;
    await persistExecutionCostAndTokens(execution, platformConfig);
    await execution.save();

    taskRepo.status = "awaiting_approval";
    taskRepo.deliveryStatus = "ready_for_review";
    await taskRepo.save();
    await syncParentTaskStatus(task._id);

    await appendLog(
      execution._id,
      "FINAL_REVIEW",
      `Changes verified and ready for your approval before GitHub delivery on branch "${proposedBranch}".`,
      "success",
    );

    await createNotification({
      userId: execution.userId,
      type: "review_ready",
      title: `Ready for review: ${task.title}`,
      message: `Verified changes for ${repository.fullName} passed code review (${lastReview?.score ?? 100}/100) and sandbox checks.`,
      link: `/tasks/${task._id}`,
    });

    await logActivity({
      userId: execution.userId,
      action: "EXECUTION_READY_FOR_APPROVAL",
      category: "agent",
      entityType: "execution",
      entityId: execution._id,
      description: `Autonomous agent prepared verified changes for ${repository.fullName}`,
    });

    return execution;
  } catch (error) {
    const isCancelled = error?.code === "EXECUTION_CANCELLED";
    execution.status = isCancelled ? "cancelled" : "failed";
    execution.error = {
      code: error?.code || "AGENT_EXECUTION_ERROR",
      message: redactText(error?.message || "Execution failed"),
      step: execution.currentStep,
    };
    execution.completedAt = new Date();
    execution.durationMs = Date.now() - startedAt;
    await persistExecutionCostAndTokens(execution, platformConfig);
    await execution.save();

    await appendLog(
      execution._id,
      execution.currentStep || "FAILED",
      redactText(error?.message || "Autonomous execution failed"),
      "error",
    );

    taskRepo.status = isCancelled ? "cancelled" : "failed";
    taskRepo.deliveryStatus = "failed";
    await taskRepo.save();
    await syncParentTaskStatus(task._id);

    if (!isCancelled) {
      await createNotification({
        userId: execution.userId,
        type: "task_failed",
        title: `Task failed: ${task.title}`,
        message: redactText(error?.message || "Execution encountered an error"),
        link: `/tasks/${task._id}`,
      });
    }

    return execution;
  }
}

export async function approveAndDeliverExecution({
  userId,
  executionId,
  deliveryInput,
  ipAddress = "",
}) {
  const execution = await TaskExecution.findOne({ _id: executionId, userId });
  if (!execution) {
    throw new NotFoundError("Task execution not found");
  }
  if (
    !["awaiting_approval", "needs_human", "approved"].includes(execution.status)
  ) {
    throw new ValidationError(
      `Execution in status "${execution.status}" cannot be delivered. Wait until changes are ready for approval.`,
    );
  }

  const [task, taskRepo, repository, generatedChange] = await Promise.all([
    Task.findOne({ _id: execution.taskId, userId }),
    TaskRepository.findById(execution.taskRepositoryId),
    Repository.findOne({ _id: execution.repositoryId, userId }),
    GeneratedChange.findOne({ executionId: execution._id }).sort({
      isFinal: -1,
      attempt: -1,
    }),
  ]);

  if (!task || !taskRepo || !repository) {
    throw new NotFoundError("Associated task or repository was not found");
  }
  if (!generatedChange || !generatedChange.files?.length) {
    throw new ValidationError("No generated file changes exist for this execution");
  }

  execution.status = "delivering";
  execution.currentStep = "GITHUB_DELIVERY";
  execution.liveActivity = {
    headline: `Delivering approved changes to ${repository.fullName}`,
    detail: `Creating Git blobs, tree, commit, and ${deliveryInput.mode} on "${deliveryInput.targetBranch}"`,
    activeRole: "github",
    activeFiles: generatedChange.files.map((f) => f.path),
    updatedAt: new Date(),
  };
  await execution.save();

  await appendLog(
    execution._id,
    "GITHUB_DELIVERY",
    `Developer approved changes. Delivering to ${repository.fullName} (${deliveryInput.mode} -> ${deliveryInput.targetBranch})...`,
  );

  try {
    const result = await deliverChangesToGitHub({
      userId,
      repository,
      task,
      execution,
      generatedChange,
      options: deliveryInput,
    });

    execution.status = "succeeded";
    execution.liveActivity = {
      headline: result.pullRequest
        ? `Delivered Pull Request #${result.pullRequest.number} to GitHub`
        : `Pushed commit to branch "${result.targetBranch}"`,
      detail: `Commit ${result.commitSha.slice(0, 7)} published cleanly.`,
      activeRole: "completed",
      activeFiles: generatedChange.files.map((f) => f.path),
      updatedAt: new Date(),
    };
    execution.delivery = {
      approved: true,
      approvedAt: new Date(),
      mode: result.mode,
      targetBranch: result.targetBranch,
      baseBranch: result.baseBranch,
      commitSha: result.commitSha,
      commitUrl: result.commitUrl,
      pullRequestUrl: result.pullRequest?.url || "",
      pullRequestNumber: result.pullRequest?.number || null,
      deliveredAt: new Date(),
    };
    await execution.save();

    taskRepo.status = "completed";
    taskRepo.deliveryStatus = result.pullRequest ? "pr_created" : "pushed";
    taskRepo.deliveredBranch = result.targetBranch;
    taskRepo.commitSha = result.commitSha;
    taskRepo.pullRequestUrl = result.pullRequest?.url || "";
    taskRepo.pullRequestNumber = result.pullRequest?.number || null;
    taskRepo.deliveredAt = new Date();
    await taskRepo.save();

    await syncParentTaskStatus(task._id);

    await appendLog(
      execution._id,
      "GITHUB_DELIVERY",
      result.pullRequest
        ? `Delivered commit ${result.commitSha.slice(0, 7)} and opened PR #${result.pullRequest.number}: ${result.pullRequest.url}`
        : `Pushed commit ${result.commitSha.slice(0, 7)} to branch "${result.targetBranch}"`,
      "success",
      result,
    );

    await createNotification({
      userId,
      type: "delivery_succeeded",
      title: `Delivered to GitHub: ${repository.fullName}`,
      message: result.pullRequest
        ? `Pull Request #${result.pullRequest.number} created on branch ${result.targetBranch}.`
        : `Changes pushed to branch ${result.targetBranch}.`,
      link: `/tasks/${task._id}`,
    });

    await logActivity({
      userId,
      action: "GITHUB_CHANGES_DELIVERED",
      category: "delivery",
      entityType: "execution",
      entityId: execution._id,
      description: `Delivered approved changes to ${repository.fullName} (${result.targetBranch})`,
      metadata: result,
      ipAddress,
    });

    return { execution, delivery: result };
  } catch (error) {
    execution.status = "awaiting_approval";
    await execution.save();
    await appendLog(
      execution._id,
      "GITHUB_DELIVERY",
      `GitHub delivery failed: ${redactText(error.message)}`,
      "error",
    );
    throw error;
  }
}

export async function spawnTaskExecutions({
  task,
  trigger = "manual",
  scheduleId = null,
  scheduleStageIndex = null,
  scheduleStageTitle = "",
  effectivePromptOverride = "",
}) {
  const taskRepos = await TaskRepository.find({ taskId: task._id });
  const createdExecutions = [];

  for (const tr of taskRepos) {
    const proposedBranch = buildProposedBranchName(
      {
        title: scheduleStageTitle
          ? `${task.title}-${scheduleStageTitle}`
          : task.title,
        _id: task._id,
      },
      randomUUID().slice(0, 8),
    );

    const exec = await TaskExecution.create({
      taskId: task._id,
      taskRepositoryId: tr._id,
      repositoryId: tr.repositoryId,
      userId: task.userId,
      scheduleId,
      scheduleStageIndex,
      scheduleStageTitle,
      effectivePrompt: effectivePromptOverride || task.prompt,
      trigger,
      status: "queued",
      currentStep: "TASK_ANALYSIS",
      maxRetries: task.maxRetries ?? 2,
      baseBranch: tr.baseBranch || "main",
      proposedBranch: tr.targetBranch || proposedBranch,
    });

    tr.status = "queued";
    tr.latestExecutionId = exec._id;
    await tr.save();

    createdExecutions.push(exec);
  }

  task.status = "queued";
  task.attempts = (task.attempts || 0) + 1;
  await task.save();

  return createdExecutions;
}

// Persistent MongoDB-backed Background Execution Queue Worker
let workerInterval = null;
let activeWorkers = 0;
const WORKER_INSTANCE_ID = `api-worker-${randomUUID().slice(0, 8)}`;

async function persistExecutionCostAndTokens(execution, platformConfig) {
  const runs = await AgentRun.find({ executionId: execution._id }).lean();
  let promptTokens = 0;
  let completionTokens = 0;
  let totalTokens = 0;
  for (const r of runs) {
    promptTokens += r.tokenUsage?.promptTokens || 0;
    completionTokens += r.tokenUsage?.completionTokens || 0;
    totalTokens += r.tokenUsage?.totalTokens || 0;
  }
  const inRate = platformConfig?.inRatePaisePer1k ?? 2;
  const outRate = platformConfig?.outRatePaisePer1k ?? 6;
  const costPaise = Number(
    ((promptTokens / 1000) * inRate + (completionTokens / 1000) * outRate).toFixed(2),
  );
  execution.tokenUsage = { promptTokens, completionTokens, totalTokens };
  execution.costPaise = costPaise;
}

export async function drainQueuedExecutionsOnce(maxConcurrency = 2) {
  const cfg = await getPlatformConfig().catch(() => null);
  if (cfg?.globalPaused) return;
  const effectiveConcurrency = cfg?.maxConcurrentRuns || maxConcurrency;
  while (activeWorkers < effectiveConcurrency) {
    const claimLock = await acquireDistributedLock("worker-claim-exec", 4000);
    if (!claimLock) break;

    let claimed = null;
    try {
      const staleThreshold = new Date(Date.now() - 10 * 60 * 1000);
      claimed = await TaskExecution.findOneAndUpdate(
        {
          status: "queued",
          $or: [{ lockedAt: null }, { lockedAt: { $lt: staleThreshold } }],
        },
        {
          $set: {
            lockedAt: new Date(),
            lockedBy: WORKER_INSTANCE_ID,
          },
        },
        { sort: { createdAt: 1 }, returnDocument: "after" },
      );
    } finally {
      await claimLock.release();
    }

    if (!claimed) break;

    activeWorkers += 1;
    executeAutonomousPipeline(claimed._id)
      .catch((err) => {
        console.error(
          "[BackgroundWorker] Execution pipeline error:",
          redactText(err.message),
        );
      })
      .finally(async () => {
        activeWorkers = Math.max(0, activeWorkers - 1);
        await TaskExecution.findByIdAndUpdate(claimed._id, {
          $set: { lockedAt: null, lockedBy: null },
        }).catch(() => {});
        await invalidateUserCaches(claimed.userId).catch(() => {});
      });
  }
}

export function startBackgroundExecutionWorker({ pollMs = 2500, concurrency = 2 } = {}) {
  if (workerInterval) return () => stopBackgroundExecutionWorker();
  workerInterval = setInterval(() => {
    drainQueuedExecutionsOnce(concurrency).catch((err) => {
      console.error("[BackgroundWorker] Poll error:", err.message);
    });
  }, pollMs);
  workerInterval.unref?.();
  return () => stopBackgroundExecutionWorker();
}

export function stopBackgroundExecutionWorker() {
  if (workerInterval) {
    clearInterval(workerInterval);
    workerInterval = null;
  }
}
