export function buildBacklogPrompt({ prompt, project = {}, slots = [] }) {
  const countGuidance =
    slots.length > 0
      ? `Generate EXACTLY ${slots.length} sequential, dependency-ordered subtasks (one for each time slot below) so the full task is delivered incrementally across the schedule.`
      : "Generate 3 to 8 well-scoped, acyclic tasks in valid JSON.";

  const system = [
    "You are an expert software architect generating an actionable, time-bound task backlog for an autonomous coding agent.",
    "Return ONLY valid JSON with no markdown or extra commentary.",
    'The JSON must have shape: { "tasks": [ ... ] }.',
    "Each task object must contain:",
    '- "taskId": short unique ID like "T-001", "T-002"',
    '- "title": concise imperative title (<= 200 chars)',
    '- "description": clear implementation details scoped to 1-4 files',
    '- "acceptance": non-empty array of concrete verifiable acceptance criteria strings',
    '- "priority": one of "low", "normal", "high", "urgent"',
    '- "dependsOn": array of prerequisite taskIds (strictly acyclic)',
    '- "filesHint": array of likely repository relative file paths',
    '- "status": "todo"',
  ].join("\n");

  const projectInfo = project?.projectName
    ? `Project: ${project.projectName} (${project.repoOwner || "owner"}/${project.repoName || "repo"}, base branch: ${project.baseBranch || "main"})${project.conventions ? `\nConventions: ${project.conventions}` : ""}`
    : "Project: AutoDev repository";

  const scheduleSummary =
    slots.length > 0
      ? `\nTime-bound delivery slots:\n${slots.map((s) => `- Slot ${s.dayNumber}: ${s.scheduledAt}`).join("\n")}`
      : "";

  const user = [
    projectInfo,
    "",
    "Goal / Requirements:",
    prompt,
    scheduleSummary,
    "",
    countGuidance,
  ]
    .filter(Boolean)
    .join("\n");

  return { system, user };
}
