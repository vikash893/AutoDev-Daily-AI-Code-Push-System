import { AdminConfig } from "../models/AdminConfig.js";
import { adminStats, globalLimits } from "../services/run.service.js";

export async function stats(_request, response) {
  response.json({ stats: await adminStats() });
}

export async function limits(_request, response) {
  response.json({ limits: await globalLimits() });
}

export async function updateLimits(request, response) {
  const config = await AdminConfig.findOneAndUpdate(
    { key: "global" },
    { $set: request.validated, $setOnInsert: { key: "global" } },
    { upsert: true, new: true, runValidators: true, setDefaultsOnInsert: true },
  );
  response.json({ limits: presentLimits(config) });
}

export async function setKillSwitch(request, response) {
  const config = await AdminConfig.findOneAndUpdate(
    { key: "global" },
    { $set: { killSwitch: request.validated.enabled }, $setOnInsert: { key: "global" } },
    { upsert: true, new: true, runValidators: true, setDefaultsOnInsert: true },
  );
  response.json({ enabled: config.killSwitch });
}

function presentLimits(config) {
  return {
    maxActiveRuns: config.maxActiveRuns,
    maxProjectsPerUser: config.maxProjectsPerUser,
    maxTasksPerProject: config.maxTasksPerProject,
    killSwitch: config.killSwitch,
  };
}
