/**
 * Deterministic mock provider used ONLY when AI_PROVIDER=mock for local development and automated tests.
 */
export async function generateWithMock({ kind, input }) {
  if (kind === "backlog") {
    const prompt = String(input?.prompt || "Build feature").slice(0, 120);
    return {
      text: JSON.stringify({
        tasks: [
          {
            taskId: "T-001",
            title: `Implement core change: ${prompt}`.slice(0, 180),
            description: `Implement the requested functionality for: ${input?.prompt || "project"}`,
            acceptance: ["Implementation satisfies requirements", "Existing tests pass"],
            priority: "high",
            dependsOn: [],
            filesHint: ["src/index.js"],
            status: "todo",
          },
          {
            taskId: "T-002",
            title: "Add unit tests and verification coverage",
            description: "Add automated tests validating the new behavior and edge cases.",
            acceptance: ["All unit tests pass cleanly"],
            priority: "normal",
            dependsOn: ["T-001"],
            filesHint: ["tests/"],
            status: "todo",
          },
        ],
      }),
      provider: "mock",
      model: "mock-v1",
      usage: { inputTokens: 150, outputTokens: 120 },
    };
  }

  // kind === "patch"
  const contextFiles = Array.isArray(input?.contextFiles) ? input.contextFiles : [];
  const targetFile = contextFiles.find((f) => f.path.endsWith(".js") && !f.path.includes("test"));

  const operations = targetFile
    ? [
        {
          action: "edit",
          path: targetFile.path,
          search: targetFile.content.split(/\r?\n/)[0] || targetFile.content,
          replace: targetFile.content.split(/\r?\n/)[0] || targetFile.content,
        },
      ]
    : [
        {
          action: "create",
          path: "AUTODEV_NOTE.md",
          content: `# ${input?.task?.title || "AutoDev Task"}\n\nGenerated in mock AI provider mode.\n`,
        },
      ];

  return {
    text: JSON.stringify({
      summary: `Mock patch for task: ${input?.task?.title || input?.runId || "task"}`,
      operations,
    }),
    provider: "mock",
    model: "mock-v1",
    usage: { inputTokens: 200, outputTokens: 80 },
  };
}
