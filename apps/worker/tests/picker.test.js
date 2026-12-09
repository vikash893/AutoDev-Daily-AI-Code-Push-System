import test from "node:test";
import assert from "node:assert/strict";
import {
  assertClaimedTaskEligible,
  getEligibilityFailure,
  selectNextTask,
} from "../src/pipeline/picker.js";

const project = { id: "p1", active: true };

test("selects the highest priority eligible TODO task", () => {
  const task = selectNextTask(
    [
      {
        id: "blocked",
        status: "TODO",
        priority: 10,
        dependencies: ["IN_PROGRESS"],
      },
      { id: "low", status: "TODO", priority: 1, dependencies: [] },
      { id: "high", status: "TODO", priority: 9, dependencies: [] },
    ],
    project,
  );
  assert.equal(task.id, "high");
});

test("rejects non-TODO, inactive, exhausted, conflicting, and blocked tasks", () => {
  assert.equal(
    getEligibilityFailure({ status: "DONE", dependencies: [] }, project),
    "task_not_todo",
  );
  assert.equal(
    getEligibilityFailure(
      { status: "TODO", dependencies: [] },
      { active: false },
    ),
    "project_inactive",
  );
  assert.equal(
    getEligibilityFailure(
      { status: "TODO", dependencies: [], attempts: 3, maxAttempts: 3 },
      project,
    ),
    "attempt_limit_reached",
  );
  assert.equal(
    getEligibilityFailure(
      { status: "TODO", dependencies: [], conflictingRun: true },
      project,
    ),
    "conflicting_run",
  );
  assert.equal(
    getEligibilityFailure(
      { status: "TODO", dependencies: [{ status: "IN_PROGRESS" }] },
      project,
    ),
    "dependencies_incomplete",
  );
});

test("supports tasks with no dependency field", () => {
  assert.equal(
    selectNextTask([{ id: "ready", status: "TODO" }], project).id,
    "ready",
  );
});

test("validates a claimed task against the pre-claim status and attempt snapshot", () => {
  const claim = {
    runId: "run-1",
    claimedFromStatus: "TODO",
    attemptCountBeforeClaim: 2,
    task: {
      id: "task-1",
      status: "IN_PROGRESS",
      attempts: 3,
      maxAttempts: 3,
      dependencies: [],
    },
    project,
  };
  assert.equal(assertClaimedTaskEligible(claim), claim);
});
