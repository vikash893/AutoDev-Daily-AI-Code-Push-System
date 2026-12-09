export const AUTH_PROVIDERS = Object.freeze({
  LOCAL: "local",
  GITHUB: "github",
  GOOGLE: "google",
});

export const TASK_STATUS = Object.freeze({
  QUEUED: "queued",
  SCHEDULED: "scheduled",
  RUNNING: "running",
  AWAITING_APPROVAL: "awaiting_approval",
  COMPLETED: "completed",
  FAILED: "failed",
  CANCELLED: "cancelled",
  NEEDS_HUMAN: "needs_human",
});

export const EXECUTION_STATUS = Object.freeze({
  QUEUED: "queued",
  ANALYZING: "analyzing",
  GENERATING: "generating",
  REVIEWING: "reviewing",
  TESTING: "testing",
  FIXING: "fixing",
  AWAITING_APPROVAL: "awaiting_approval",
  APPROVED: "approved",
  DELIVERING: "delivering",
  SUCCEEDED: "succeeded",
  FAILED: "failed",
  CANCELLED: "cancelled",
  NEEDS_HUMAN: "needs_human",
});

export const PIPELINE_STEPS = Object.freeze([
  "TASK_ANALYSIS",
  "REPO_ANALYSIS",
  "CODE_GENERATION",
  "CODE_REVIEW",
  "TESTING",
  "AUTO_FIX",
  "FINAL_REVIEW",
  "GITHUB_DELIVERY",
]);

export const EXECUTION_MODES = Object.freeze({
  AUTONOMOUS: "autonomous",
  REVIEW_BEFORE_PUSH: "review_before_push",
  PLAN_ONLY: "plan_only",
});

export const SCHEDULE_UNITS = Object.freeze({
  MINUTES: "minutes",
  HOURS: "hours",
  DAYS: "days",
});

export const SCHEDULE_STATUS = Object.freeze({
  ACTIVE: "active",
  PAUSED: "paused",
  CANCELLED: "cancelled",
  COMPLETED: "completed",
});

export const REVIEW_VERDICTS = Object.freeze({
  APPROVED: "approved",
  CHANGES_REQUESTED: "changes_requested",
  REJECTED: "rejected",
});

export const DELIVERY_MODES = Object.freeze({
  DRAFT_PR: "draft_pr",
  PULL_REQUEST: "pr",
  BRANCH_PUSH: "branch_push",
});