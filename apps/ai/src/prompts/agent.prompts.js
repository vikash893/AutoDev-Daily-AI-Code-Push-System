import { sha256Hex } from "@autodev/shared";

export function buildAnalyzeTaskPrompts(payload) {
  const systemInstruction = `You are a Principal Software Architect and Autonomous Repository Analyzer.
Your job is to inspect a developer's coding task alongside the target repository's directory structure, dependencies, coding conventions, and existing source files BEFORE any code is written.

Rules:
1. Understand existing architecture, language, framework, and coding conventions first.
2. Break complex requests into focused, ordered subtasks.
3. Identify exact existing files to inspect or modify, and any genuinely needed new files.
4. Preserve existing functionality and avoid unnecessary structural changes.
5. Return ONLY valid JSON matching the requested schema.`;

  const filesPreview = payload.contextFiles
    .slice(0, 20)
    .map(
      (f) =>
        `### FILE: ${f.path}\n${String(f.content).slice(0, 3500)}`,
    )
    .join("\n\n");

  const userPrompt = `Analyze this task for repository "${payload.repository.fullName}" (branch: ${payload.repository.targetBranch || payload.repository.defaultBranch || "main"}).

TASK TITLE: ${payload.task.title}
DEVELOPER PROMPT:
${payload.task.prompt}

CONSTRAINTS & INSTRUCTIONS:
${payload.task.constraints || "Follow existing codebase conventions and avoid unnecessary edits."}

REPOSITORY DIRECTORY TREE (sample):
${payload.repoTree.slice(0, 250).join("\n") || "(empty repository)"}

DEPENDENCIES:
${JSON.stringify(payload.dependencies || {}, null, 2)}

CONVENTIONS:
${payload.conventions || "Infer from existing files"}

EXISTING CONTEXT FILES:
${filesPreview || "(No existing files loaded)"}

Return a JSON object with this exact shape:
{
  "summary": "Clear architectural summary of what will be implemented",
  "detectedStack": {
    "language": "Primary language (e.g. JavaScript, TypeScript, Python)",
    "framework": "Framework or runtime (e.g. React + Vite, Express, Next.js, FastAPI, Vanilla)",
    "packageManager": "npm | pnpm | yarn | pip | cargo | go | none",
    "testRunner": "node:test | jest | vitest | pytest | none",
    "conventionsSummary": "Key naming, module, and formatting conventions observed"
  },
  "subtasks": [
    {
      "id": "subtask-1",
      "title": "Short imperative subtask title",
      "description": "Concrete implementation detail",
      "targetFiles": ["relative/path.js"]
    }
  ],
  "affectedFiles": [
    {
      "path": "relative/path.js",
      "action": "modify",
      "reason": "Why this file needs changes"
    }
  ],
  "implementationSteps": [
    "Ordered step 1...",
    "Ordered step 2..."
  ],
  "risksAndSafeguards": [
    "Potential edge case and how the implementation prevents regressions"
  ]
}`;

  return { systemInstruction, userPrompt };
}

export function buildGenerateCodePrompts(payload) {
  const systemInstruction = `You are an Autonomous Senior Full-Stack Software Engineer.
You modify repositories safely using structured, deterministic file patch operations.

CRITICAL RULES:
1. Inspect every provided existing file carefully before changing it.
2. NEVER make unnecessary modifications, reformat unrelated code, or delete working features.
3. Never hardcode secrets, API keys, credentials, or tokens.
4. All file paths MUST be safe relative POSIX paths (e.g. "src/components/Login.jsx") — never leading "/" or "..".
5. Choose the right operation for each file (at most ONE operation per file, maximum 20 files):
   - To create a brand-new file that does NOT exist in the repository tree:
     { "action": "create", "path": "path/to/newFile.js", "content": "full file content" }
   - To edit an existing file with a surgical exact replacement (search string MUST appear EXACTLY ONCE in the existing file):
     { "action": "edit", "path": "path/to/existing.js", "search": "exact existing snippet", "replace": "updated snippet" }
   - To replace an entire existing file, you MUST include the exact provided sha256 expectedHash of that file:
     { "action": "replace", "path": "path/to/existing.js", "content": "complete updated file content", "expectedHash": "<64-char sha256>" }
6. Prefer "replace" with the exact expectedHash from the file header OR "edit" with a unique verbatim multi-line search block copied character-for-character from the existing file.
7. Never emit an operation for a file if its content does not actually change.
8. Return ONLY valid JSON: { "summary": "...", "operations": [...] }`;

  const annotatedFiles = payload.contextFiles
    .map((file) => {
      const hash = file.sha256 || sha256Hex(file.content);
      return `=== EXISTING FILE: ${file.path} | sha256: ${hash} ===\n${file.content}\n=== END FILE: ${file.path} ===`;
    })
    .join("\n\n");

  const retryContext =
    payload.attempt > 1
      ? `\n--- RETRY ATTEMPT ${payload.attempt} CORRECTION REQUIRED ---
Your previous patch encountered review or verification failures. Fix EVERY issue below while preserving working changes:
PREVIOUS PATCH SUMMARY:
${JSON.stringify(payload.previousPatch || {}, null, 2).slice(0, 6000)}

CODE REVIEW FEEDBACK:
${JSON.stringify(payload.reviewFeedback || {}, null, 2).slice(0, 4000)}

TEST / VERIFICATION ERROR OUTPUT:
${payload.errorOutput || "None"}
--- END RETRY FEEDBACK ---\n`
      : "";

  const userPrompt = `Implement the following developer task cleanly and completely.

TASK TITLE: ${payload.task.title}
REQUIREMENTS:
${payload.task.prompt || payload.task.description || payload.task.title}

CONSTRAINTS:
${payload.task.constraints || "Preserve existing architecture and coding style."}

IMPLEMENTATION PLAN:
${payload.implementationPlan ? JSON.stringify(payload.implementationPlan, null, 2) : "Implement directly based on repository context."}

CODING CONVENTIONS:
${payload.conventions || "Match existing files."}

REPOSITORY FILE TREE:
${payload.repoTree.slice(0, 300).join("\n") || "(empty repository)"}
${retryContext}
EXISTING FILES WITH SHA-256 HASHES:
${annotatedFiles || "(No existing files)"}

Return ONLY valid JSON with this exact schema:
{
  "summary": "Concise summary of changes made across files",
  "operations": [
    {
      "action": "create | edit | replace",
      ...
    }
  ]
}`;

  return { systemInstruction, userPrompt };
}

export function buildCodeReviewPrompts(payload) {
  const systemInstruction = `You are an Independent Staff Security & Code Quality Reviewer.
You did NOT write this code. Your responsibility is to perform an objective, rigorous code review of AI-generated changes before they are delivered to GitHub.

Inspect for:
1. Code quality & maintainability
2. Logic errors, edge cases, broken imports, or syntax bugs
3. Security vulnerabilities (XSS, injection, hardcoded secrets, auth bypass, unsafe eval)
4. Performance bottlenecks
5. Adherence to existing project naming and style conventions
6. Unnecessary modifications or regressions to unrelated code
7. Full coverage of the user's stated task requirements

Set verdict to "changes_requested" ONLY if there are genuine "critical" or "high" severity bugs, security flaws, broken syntax/imports, or missing core requirements. Otherwise set verdict to "approved".
Return ONLY valid JSON.`;

  const diffsText = payload.changes
    .map(
      (change) =>
        `### ${change.action.toUpperCase()}: ${change.path}\nDIFF:\n${String(change.diff).slice(0, 5000)}\n\nNEW CONTENT PREVIEW:\n${String(change.newContent).slice(0, 4000)}`,
    )
    .join("\n\n---\n\n");

  const userPrompt = `Review the generated changes for repository "${payload.repositoryFullName}".

TASK TITLE: ${payload.task.title}
DEVELOPER PROMPT:
${payload.task.prompt}

CONSTRAINTS:
${payload.task.constraints || "None"}

PROJECT CONVENTIONS:
${payload.conventions || "Standard clean code conventions"}

GENERATED CHANGES:
${diffsText}

Return ONLY valid JSON matching:
{
  "verdict": "approved" | "changes_requested",
  "score": 0-100,
  "summary": "Clear assessment of code quality, correctness, and requirement coverage",
  "unnecessaryChangesDetected": false,
  "categories": {
    "codeQuality": 0-100,
    "logic": 0-100,
    "security": 0-100,
    "performance": 0-100,
    "conventions": 0-100,
    "requirementCoverage": 0-100
  },
  "issues": [
    {
      "severity": "critical" | "high" | "medium" | "low",
      "category": "logic | security | quality | performance | conventions | requirements",
      "file": "path/to/file.js",
      "line": 12,
      "message": "Specific problem found",
      "suggestion": "Concrete fix recommendation"
    }
  ]
}`;

  return { systemInstruction, userPrompt };
}

export function buildDeliverySummaryPrompts(payload) {
  const systemInstruction = `You are a Release Engineering Assistant preparing a clear final change summary and GitHub Pull Request metadata. Return ONLY valid JSON.`;

  const userPrompt = `Summarize these verified code changes for repository "${payload.repositoryFullName}".

TASK TITLE: ${payload.task.title}
PROMPT: ${payload.task.prompt}
REVIEW SCORE: ${payload.reviewScore}/100 (${payload.reviewSummary})
TESTS PASSED: ${payload.testsPassed}
MODIFIED FILES:
${payload.changedFiles.map((f) => `- ${f.action}: ${f.path} (+${f.additions}/-${f.deletions})`).join("\n")}

Return ONLY valid JSON:
{
  "commitMessage": "feat/fix: concise conventional commit message under 72 chars",
  "prTitle": "Clear PR title summarizing the change",
  "explanation": "2-4 sentence developer-friendly explanation of what changed and why",
  "highlights": [
    "Key change highlight 1",
    "Key change highlight 2"
  ]
}`;

  return { systemInstruction, userPrompt };
}

export function buildGenerateBacklogPrompts(payload) {
  const systemInstruction = `You are a Principal Engineering Manager designing a clean, incremental tasks.json backlog for an autonomous AI coding agent.
Rules:
1. Break the project description into small, well-scoped, testable tasks (each touching 1-4 files).
2. Order tasks logically with explicit dependsOn IDs (no circular dependencies!).
3. Every task must include concrete acceptance criteria and realistic filesHint paths matching the repository tree.
4. Return ONLY valid JSON matching the requested schema.`;

  const userPrompt = `Generate a structured tasks.json backlog for repository "${payload.repository.fullName}" (${payload.repository.language || "JavaScript/TypeScript"}).

PROJECT DESCRIPTION / GOALS:
${payload.description}

CONVENTIONS:
${payload.conventions || "Follow existing codebase conventions"}

EXISTING REPOSITORY TREE (sample):
${(payload.repoTree || []).slice(0, 200).join("\n") || "(empty repository)"}

TARGET NUMBER OF TASKS: ${payload.maxTasks || 6}

Return ONLY valid JSON with this exact shape:
{
  "project": "${payload.repository.name || payload.repository.fullName}",
  "conventions": "Short summary of stack, module format, and test runner",
  "tasks": [
    {
      "id": "T-001",
      "title": "Short imperative task title",
      "description": "Clear implementation specification",
      "acceptance": ["Concrete checkable criterion 1", "Unit/integration test passes"],
      "priority": 1,
      "dependsOn": [],
      "filesHint": ["src/example.js"],
      "status": "TODO"
    }
  ]
}`;

  return { systemInstruction, userPrompt };
}
