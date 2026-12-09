import assert from "node:assert/strict";
import { test } from "node:test";
import { runSchema } from "../../../packages/contracts/run.schema.js";
import { taskSchema } from "../../../packages/contracts/task.schema.js";

test("shared run contract accepts cancelled runs", () => {
  const parsed = runSchema.safeParse({
    projectId: "project-id",
    taskId: "task-id",
    status: "cancelled",
  });
  assert.equal(parsed.success, true);
});

test("shared task contract validates acceptance criteria and common fields", () => {
  const parsed = taskSchema.safeParse({
    taskId: "task-1",
    title: "Add login",
    description: "Implement user login",
    acceptance: ["Invalid credentials are rejected"],
  });
  assert.equal(parsed.success, true);
  assert.equal(taskSchema.safeParse({
    title: "Missing criteria",
    description: "This task has no acceptance criteria",
    acceptance: [],
  }).success, false);
});
