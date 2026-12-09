import { HttpError } from "../utils/http-error.js";

async function postAi(path, body) {
  const baseUrl = process.env.AI_SERVICE_URL;
  if (!baseUrl) throw new HttpError(503, "AI service is not configured");
  const headers = { "content-type": "application/json" };
  if (process.env.AI_SERVICE_TOKEN) headers.authorization = `Bearer ${process.env.AI_SERVICE_TOKEN}`;
  let response;
  try {
    response = await fetch(new URL(path, baseUrl), {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(90000),
    });
  } catch {
    throw new HttpError(502, "AI service is unavailable");
  }
  if (!response.ok) {
    let errDetail = "";
    try {
      const errJson = await response.json();
      errDetail = errJson?.error?.message || "";
    } catch {
      errDetail = "";
    }
    throw new HttpError(
      response.status === 503 ? 503 : 502,
      errDetail || `AI service returned HTTP ${response.status}`,
    );
  }
  try {
    return await response.json();
  } catch {
    throw new HttpError(502, "AI service returned invalid JSON");
  }
}

export function generateBacklog({ project, prompt, schedule, apiKey }) {
  return postAi("/api/v1/tasks/generate", {
    prompt,
    ...(schedule ? { schedule } : {}),
    ...(apiKey ? { apiKey } : {}),
    ...(project.model && project.model !== "default" ? { model: project.model } : {}),
    project: {
      projectName: project.projectName,
      repoOwner: project.repoOwner,
      repoName: project.repoName,
      baseBranch: project.baseBranch,
      conventions: project.conventions || "",
    },
  });
}

export function requestPatch(payload) {
  return postAi("/api/v1/internal/ai/generate-patch", payload);
}
