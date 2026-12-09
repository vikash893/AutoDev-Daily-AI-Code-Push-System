import { sha256 } from "../utils/json.js";

export function buildPatchPrompt({
  task,
  conventions = "",
  repoTree = [],
  contextFiles = [],
  previousPatch = null,
  errorOutput = null,
  attempt = 0,
}) {
  const system = [
    "You are an autonomous senior software engineer generating minimal, safe, production-quality code patches.",
    "Return ONLY valid JSON matching the exact schema:",
    '{ "summary": "concise summary", "operations": [ ... ] }',
    "",
    "Allowed operation shapes:",
    '1. { "action": "create", "path": "relative/path.js", "content": "full file text" }',
    '2. { "action": "replace", "path": "relative/path.js", "content": "full new file text", "expectedHash": "<64-char sha256 of current file>" }',
    '3. { "action": "edit", "path": "relative/path.js", "search": "exact unique snippet to match once", "replace": "replacement snippet" }',
    "",
    "Strict rules:",
    "- Never output absolute paths, '..' traversal, .env files, secrets, binary files, or .github/workflows edits.",
    "- For 'edit', the 'search' string must match the target file contents EXACTLY ONCE.",
    "- For 'replace', include the exact 64-char 'expectedHash' shown for that file.",
    "- Keep changes minimal, clean, and adhere to existing repository conventions.",
  ].join("\n");

  const filesSection = contextFiles
    .map((file) => {
      const hash = file.sha256 || sha256(file.content);
      return [
        `--- FILE: ${file.path} (sha256: ${hash}${file.truncated ? ", truncated" : ""}) ---`,
        file.content,
      ].join("\n");
    })
    .join("\n\n");

  const retrySection =
    attempt > 0 && (previousPatch || errorOutput)
      ? [
          "",
          `=== RETRY ATTEMPT ${attempt} ===`,
          previousPatch
            ? `Previous Patch:\n${typeof previousPatch === "string" ? previousPatch : JSON.stringify(previousPatch, null, 2)}`
            : "",
          errorOutput ? `Verification Failure Output:\n${errorOutput}` : "",
          "Fix the root cause of the verification failure cleanly.",
        ]
          .filter(Boolean)
          .join("\n")
      : "";

  const user = [
    `Task: ${JSON.stringify(task)}`,
    conventions ? `Coding Conventions: ${conventions}` : "",
    `Repository Tree (${repoTree.length} files):\n${repoTree.slice(0, 200).join("\n")}`,
    "",
    "Context Files:",
    filesSection || "(no context files provided)",
    retrySection,
  ]
    .filter(Boolean)
    .join("\n\n");

  return { system, user };
}
