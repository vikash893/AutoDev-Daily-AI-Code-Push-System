export function buildBacklogPrompt({ prompt, project = {} }) {
  const system = [
    "You are an expert software architect generating an actionable task backlog for an autonomous coding agent.",
    "Return ONLY valid JSON with no markdown or extra commentary.",
    'The JSON must have shape: { "tasks": [ ... ] }.',
    "Each task object must contain:",
    '- "taskId": short unique ID like "T-001", "T-002"',
    '- "title": concise imperative title (<= 200 chars)',
    '- "description": clear implementation details',
    '- "acceptance": non-empty array of concrete verifiable acceptance criteria strings',
    '- "priority": one of "low", "normal", "high", "urgent"',
    '- "dependsOn": array of prerequisite taskIds (strictly acyclic)',
    '- "filesHint": array of likely repository relative file paths',
    '- "status": "todo"',
  ].join("\n");

  const projectInfo = project?.projectName
    ? `Project: ${project.projectName} (${project.repoOwner || "owner"}/${project.repoName || "repo"}, base branch: ${project.baseBranch || "main"})`
    : "Project: AutoDev repository";

  const user = [
    projectInfo,
    "",
    "Goal / Requirements:",
    prompt,
    "",
    "Generate 3 to 8 well-scoped, acyclic tasks in valid JSON.",
  ].join("\n");

  return { system, user };
}
