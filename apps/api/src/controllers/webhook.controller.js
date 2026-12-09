import { createHmac, timingSafeEqual } from "node:crypto";
import { UnauthorizedError } from "@autodev/shared";
import {
  Repository,
  Task,
  TaskExecution,
  TaskRepository,
} from "../models/index.js";
import { createNotification, logActivity } from "../services/audit.service.js";
import { invalidateUserCaches } from "../services/cache.service.js";

function verifyGitHubSignature(rawBody, signatureHeader, secret) {
  if (!secret) {
    throw new UnauthorizedError("GITHUB_WEBHOOK_SECRET is not configured");
  }
  if (!signatureHeader || !signatureHeader.startsWith("sha256=")) {
    throw new UnauthorizedError("Missing X-Hub-Signature-256 header");
  }
  const expected = `sha256=${createHmac("sha256", secret)
    .update(rawBody || Buffer.from(""))
    .digest("hex")}`;
  const sigBuf = Buffer.from(signatureHeader);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !timingSafeEqual(sigBuf, expBuf)) {
    throw new UnauthorizedError("Invalid GitHub webhook signature");
  }
}

export async function handleGitHubWebhook(req, res, next) {
  try {
    const secret = process.env.GITHUB_WEBHOOK_SECRET || "";
    const sigHeader = req.headers["x-hub-signature-256"] || "";
    const rawBody =
      req.rawBody || Buffer.from(JSON.stringify(req.body || {}), "utf8");

    verifyGitHubSignature(rawBody, String(sigHeader), secret);

    const event = String(req.headers["x-github-event"] || "");
    const payload = req.body || {};

    if (event === "ping") {
      return res.json({ received: true, event: "ping" });
    }

    if (event === "pull_request" && payload.pull_request) {
      const pr = payload.pull_request;
      const action = payload.action;
      const repoFullName = payload.repository?.full_name || "";
      const prNumber = pr.number;

      const matchingRepos = await Repository.find({
        fullName: repoFullName,
      })
        .select("_id userId")
        .lean();
      const repoIds = matchingRepos.map((r) => r._id);

      const taskRepo = await TaskRepository.findOne({
        repositoryId: { $in: repoIds },
        pullRequestNumber: prNumber,
      });

      if (taskRepo) {
        if (action === "closed" && pr.merged) {
          taskRepo.status = "completed";
          taskRepo.deliveryStatus = "pr_created";
          await taskRepo.save();

          await Task.updateOne(
            { _id: taskRepo.taskId },
            { $set: { status: "completed", workerStatus: "DONE" } },
          );

          if (taskRepo.latestExecutionId) {
            await TaskExecution.updateOne(
              { _id: taskRepo.latestExecutionId },
              {
                $push: {
                  logs: {
                    step: "GITHUB_DELIVERY",
                    level: "success",
                    message: `Pull Request #${prNumber} merged on GitHub by @${pr.merged_by?.login || "maintainer"}.`,
                    timestamp: new Date(),
                  },
                },
              },
            );
          }

          await createNotification({
            userId: taskRepo.userId,
            type: "task_completed",
            title: `PR #${prNumber} merged: ${repoFullName}`,
            message: `GitHub confirmed PR #${prNumber} was merged. Task marked DONE.`,
            link: `/tasks/${taskRepo.taskId}`,
          });

          await logActivity({
            userId: taskRepo.userId,
            action: "GITHUB_PR_MERGED",
            category: "delivery",
            entityType: "task",
            entityId: taskRepo.taskId,
            description: `PR #${prNumber} merged on ${repoFullName}`,
          });
        } else if (action === "closed" && !pr.merged) {
          taskRepo.status = "awaiting_approval";
          await taskRepo.save();

          await Task.updateOne(
            { _id: taskRepo.taskId },
            { $set: { workerStatus: "TODO" } },
          );

          await createNotification({
            userId: taskRepo.userId,
            type: "task_failed",
            title: `PR #${prNumber} closed without merge`,
            message: `PR #${prNumber} on ${repoFullName} was closed without merging.`,
            link: `/tasks/${taskRepo.taskId}`,
          });
        }

        await invalidateUserCaches(taskRepo.userId);
      }

      return res.json({
        received: true,
        event,
        action,
        matched: Boolean(taskRepo),
      });
    }

    return res.json({ received: true, event });
  } catch (error) {
    return next(error);
  }
}
