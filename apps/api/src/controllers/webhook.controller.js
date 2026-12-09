import { createHmac, timingSafeEqual } from "node:crypto";
import { Project } from "../models/Project.js";
import { Run } from "../models/Run.js";
import { RunLog } from "../models/RunLog.js";
import { Task } from "../models/Task.js";
import { Lock } from "../models/Lock.js";
import { Notification } from "../models/Notification.js";
import { HttpError } from "../utils/http-error.js";

export async function githubWebhook(request, response) {
  verifySignature(request.body, request.get("x-hub-signature-256"));
  const event = request.get("x-github-event");
  if (event === "pull_request") {
    let payload;
    try {
      payload = JSON.parse(request.body.toString("utf8"));
    } catch {
      throw new HttpError(400, "Invalid webhook JSON");
    }
    await syncPullRequest(payload);
  }
  response.status(202).json({ received: true });
}

function verifySignature(body, signature) {
  const secret = process.env.GITHUB_WEBHOOK_SECRET;
  if (!secret) throw new HttpError(503, "GitHub webhook is not configured");
  if (!Buffer.isBuffer(body) || !signature) throw new HttpError(401, "Invalid webhook signature");
  const expected = `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
  const receivedBytes = Buffer.from(signature);
  const expectedBytes = Buffer.from(expected);
  if (receivedBytes.length !== expectedBytes.length || !timingSafeEqual(receivedBytes, expectedBytes)) {
    throw new HttpError(401, "Invalid webhook signature");
  }
}

async function syncPullRequest(payload) {
  const pullRequest = payload.pull_request;
  const repoOwner = payload.repository?.owner?.login;
  const repoName = payload.repository?.name;
  if (!pullRequest || !repoOwner || !repoName) return;
  const project = await Project.findOne({
    repoOwner: { $regex: `^${escapeRegex(repoOwner)}$`, $options: "i" },
    repoName: { $regex: `^${escapeRegex(repoName)}$`, $options: "i" },
  });
  if (!project) return;

  const task = await Task.findOne({ projectId: project.id, prNumber: pullRequest.number });
  if (!task) return;
  task.prUrl = pullRequest.html_url || task.prUrl;
  if (pullRequest.merged) {
    task.status = "done";
  } else if (payload.action === "closed" && task.status === "in_review") {
    task.status = "todo";
  }
  await task.save();

  if (pullRequest.merged) {
    const run = await Run.findOne({
      projectId: project.id,
      taskId: task.taskId,
      status: { $in: ["queued", "running"] },
    }).sort({ createdAt: -1 });
    if (run) {
      run.status = "succeeded";
      run.prUrl = task.prUrl;
      run.completedAt = new Date();
      run.duration = run.startedAt ? run.completedAt.getTime() - run.startedAt.getTime() : 0;
      await run.save();
      await Lock.deleteOne({ projectId: project.id, runId: run.id });
      await RunLog.create({
        runId: run.id,
        step: "github",
        message: `Pull request #${pullRequest.number} was merged`,
      });
    }
    await Notification.create({
      userId: project.ownerId,
      projectId: project.id,
      runId: run?._id || null,
      type: "pr_merged",
      title: `PR #${pullRequest.number} merged`,
      message: `${project.projectName}: ${task.taskId} marked done on merge.`,
      prUrl: task.prUrl || "",
    });
  } else if (payload.action === "closed") {
    await Notification.create({
      userId: project.ownerId,
      projectId: project.id,
      type: "info",
      title: `PR #${pullRequest.number} closed without merge`,
      message: `${project.projectName}: ${task.taskId} returned to todo.`,
      prUrl: task.prUrl || "",
    });
  }
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
