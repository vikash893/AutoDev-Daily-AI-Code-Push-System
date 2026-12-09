import { Types } from "mongoose";
import { Project } from "../models/Project.js";
import { Run } from "../models/Run.js";
import { RunLog } from "../models/RunLog.js";
import { accessibleProject, ownedProject } from "../services/project.service.js";
import { cancelRun, createRun } from "../services/run.service.js";
import { HttpError } from "../utils/http-error.js";
import { redactSecrets } from "../utils/redact-secrets.js";

export async function createProjectRun(request, response) {
  const project = await ownedProject(request.params.id, request.user.id);
  response.status(202).json({ run: await createRun(project, request.validated) });
}

export async function listUserRuns(request, response) {
  const projects = await Project.find({
    $or: [{ ownerId: request.user.id }, { reviewers: request.user.id }],
  })
    .select("_id projectName")
    .lean();
  const projectMap = new Map(projects.map((p) => [String(p._id), p.projectName]));
  const projectIds = projects.map((p) => p._id);
  const runs = await Run.find({ projectId: { $in: projectIds } }).sort({ createdAt: -1 }).limit(100);
  response.json({
    runs: runs.map((run) => {
      const json = publicRun(run);
      json.projectName = projectMap.get(String(json.projectId)) || "";
      return json;
    }),
  });
}

export async function listProjectRuns(request, response) {
  await accessibleProject(request.params.id, request.user);
  const runs = await Run.find({ projectId: request.params.id }).sort({ createdAt: -1 }).limit(100);
  response.json({ runs: runs.map(publicRun) });
}

export async function getRun(request, response) {
  const run = await accessibleRun(request.params.runId, request.user);
  const logs = await RunLog.find({ runId: run.id }).sort({ timestamp: 1 }).limit(1000);
  response.json({ run: publicRun(run), logs: logs.map(publicLog) });
}

export async function cancelRunRequest(request, response) {
  const run = await ownedRun(request.params.runId, request.user.id);
  response.json({ run: publicRun(await cancelRun(run)) });
}

export async function streamRun(request, response) {
  const runId = request.params.runId;
  await accessibleRun(runId, request.user);
  const cursorValue = request.get("last-event-id") || request.query.after;
  let cursor = cursorValue && Types.ObjectId.isValid(cursorValue)
    ? new Types.ObjectId(cursorValue)
    : new Types.ObjectId("000000000000000000000000");
  let polling = false;
  response.status(200);
  response.set({
    "content-type": "text/event-stream",
    "cache-control": "no-cache, no-transform",
    connection: "keep-alive",
    "x-accel-buffering": "no",
  });
  response.flushHeaders();
  response.write(": connected\n\n");

  const poll = async () => {
    if (polling || response.writableEnded) return;
    polling = true;
    try {
      const logs = await RunLog.find({ runId, _id: { $gt: cursor } }).sort({ _id: 1 }).limit(100);
      for (const log of logs) {
        cursor = log._id;
        response.write(`id: ${log.id}\nevent: log\ndata: ${JSON.stringify(publicLog(log))}\n\n`);
      }
      const run = await Run.findById(runId).select("status");
      if (run && ["succeeded", "failed", "needs_human", "cancelled"].includes(run.status)) {
        response.write(`event: status\ndata: ${JSON.stringify({ status: run.status })}\n\n`);
        clearInterval(interval);
        response.end();
      }
    } catch (error) {
      clearInterval(interval);
      response.destroy(error);
    } finally {
      polling = false;
    }
  };
  const interval = setInterval(poll, 1000);
  response.on("close", () => clearInterval(interval));
  await poll();
}

function publicRun(run) {
  const value = run.toJSON();
  value.errorMessage = redactSecrets(value.errorMessage || "");
  return value;
}

function publicLog(log) {
  const value = log.toJSON();
  value.message = redactSecrets(value.message);
  return value;
}

async function ownedRun(runId, userId) {
  if (!Types.ObjectId.isValid(runId)) throw new HttpError(400, "Invalid run ID");
  const run = await Run.findById(runId);
  if (!run) throw new HttpError(404, "Run not found");
  const project = await Project.exists({ _id: run.projectId, ownerId: userId });
  if (!project) throw new HttpError(404, "Run not found");
  return run;
}

async function accessibleRun(runId, user) {
  if (!Types.ObjectId.isValid(runId)) throw new HttpError(400, "Invalid run ID");
  const run = await Run.findById(runId);
  if (!run) throw new HttpError(404, "Run not found");
  await accessibleProject(run.projectId, user);
  return run;
}
