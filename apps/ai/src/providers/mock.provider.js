/**
 * Deterministic mock provider used ONLY when AI_PROVIDER=mock for local development and automated tests.
 */
export async function generateWithMock({ kind, input }) {
  if (kind === "backlog") {
    const prompt = String(input?.prompt || "Build feature").slice(0, 120);
    const desiredCount = Math.max(
      1,
      Math.min(10, Number(input?.slots?.length || input?.schedule?.taskCount || input?.schedule?.totalDays || 2)),
    );

    const tasks = Array.from({ length: desiredCount }, (_, idx) => {
      const num = idx + 1;
      const taskId = `T-${String(num).padStart(3, "0")}`;
      const prevId = idx > 0 ? `T-${String(idx).padStart(3, "0")}` : null;
      return {
        taskId,
        title:
          num === 1
            ? `Part ${num}/${desiredCount}: ${prompt}`.slice(0, 180)
            : `Part ${num}/${desiredCount}: Extend and verify ${prompt}`.slice(0, 180),
        description: `Time-bound milestone ${num} of ${desiredCount} for: ${input?.prompt || "project"}`,
        acceptance: [`Milestone ${num} implemented cleanly`, "Lint and tests pass"],
        priority: num === 1 ? "high" : "normal",
        dependsOn: prevId ? [prevId] : [],
        filesHint: ["src/"],
        status: "todo",
      };
    });

    return {
      text: JSON.stringify({ tasks }),
      provider: "mock",
      model: "mock-v1",
      usage: { inputTokens: 150, outputTokens: 120 },
    };
  }

  // kind === "patch"
  const rawId = String(input?.task?.taskId || input?.runId || "task")
    .replace(/[^a-zA-Z0-9_-]/g, "-")
    .slice(0, 40);
  const notePath = `AUTODEV_MOCK_${rawId || "task"}.md`;
  const operations = [
    {
      action: "create",
      path: notePath,
      content: [
        `# ${input?.task?.title || "AutoDev Task"}`,
        "",
        `- Task ID: ${input?.task?.taskId || "N/A"}`,
        `- Run ID: ${input?.runId || "N/A"}`,
        "",
        input?.task?.description || "Generated in mock AI provider mode.",
        "",
      ].join("\n"),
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
