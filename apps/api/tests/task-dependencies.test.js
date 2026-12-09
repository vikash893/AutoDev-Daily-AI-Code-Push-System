import assert from "node:assert/strict";
import { test } from "node:test";
import { assertAcyclicTasks } from "../src/services/task.service.js";

test("task dependency validator accepts a valid dependency chain", () => {
  assert.doesNotThrow(() => assertAcyclicTasks([
    { taskId: "setup", dependsOn: [] },
    { taskId: "feature", dependsOn: ["setup"] },
  ]));
});

test("task dependency validator rejects cycles and unknown task IDs", () => {
  assert.throws(() => assertAcyclicTasks([
    { taskId: "a", dependsOn: ["b"] },
    { taskId: "b", dependsOn: ["a"] },
  ]), /cycle/);
  assert.throws(() => assertAcyclicTasks([
    { taskId: "a", dependsOn: ["missing"] },
  ]), /Unknown task dependency/);
});
