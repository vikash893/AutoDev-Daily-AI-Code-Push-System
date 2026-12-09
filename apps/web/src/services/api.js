import axios from "axios";

const TOKEN_STORAGE_KEY = "autodev_token";
const BASE_URL = import.meta.env?.VITE_API_BASE_URL || "";

let unauthorizedHandler = null;

export function setUnauthorizedHandler(fn) {
  unauthorizedHandler = fn;
}

export function getStoredToken() {
  return localStorage.getItem(TOKEN_STORAGE_KEY) || "";
}

export function setStoredToken(token) {
  if (token) {
    localStorage.setItem(TOKEN_STORAGE_KEY, token);
  } else {
    localStorage.removeItem(TOKEN_STORAGE_KEY);
  }
}

export const http = axios.create({
  baseURL: BASE_URL,
  headers: {
    "Content-Type": "application/json",
  },
});

http.interceptors.request.use((config) => {
  const token = getStoredToken();
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

http.interceptors.response.use(
  (response) => response,
  (error) => {
    if (error?.response?.status === 401 && unauthorizedHandler) {
      unauthorizedHandler();
    }
    return Promise.reject(error);
  },
);

export function getApiErrorMessage(error, fallback = "Request failed") {
  const data = error?.response?.data;
  const details = data?.error?.details;
  if (Array.isArray(details) && details.length > 0) {
    return details.map((d) => (d.path ? `${d.path}: ${d.message}` : d.message)).join("; ");
  }
  return data?.error?.message || data?.message || error?.message || fallback;
}

export const authApi = {
  register: (payload) => http.post("/api/v1/auth/register", payload).then((r) => r.data),
  login: (payload) => http.post("/api/v1/auth/login", payload).then((r) => r.data),
  me: () => http.get("/api/v1/auth/me").then((r) => r.data),
  saveAiKey: (apiKey) => http.post("/api/v1/auth/ai-key", { apiKey }).then((r) => r.data),
};

export const notificationsApi = {
  list: () => http.get("/api/v1/notifications").then((r) => r.data),
  markRead: (id) => http.patch(`/api/v1/notifications/${encodeURIComponent(id)}/read`).then((r) => r.data),
  markAllRead: () => http.post("/api/v1/notifications/read-all").then((r) => r.data),
};

export const githubApi = {
  connect: (payload) => http.post("/api/v1/github/connect", payload).then((r) => r.data),
  listRepos: () => http.get("/api/v1/github/repos").then((r) => r.data),
  listBranches: (owner, repo) =>
    http.get(`/api/v1/github/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/branches`).then((r) => r.data),
};

export const projectsApi = {
  list: () => http.get("/api/v1/projects").then((r) => r.data),
  get: (id) => http.get(`/api/v1/projects/${encodeURIComponent(id)}`).then((r) => r.data),
  create: (payload) => http.post("/api/v1/projects", payload).then((r) => r.data),
  update: (id, payload) => http.patch(`/api/v1/projects/${encodeURIComponent(id)}`, payload).then((r) => r.data),
  pause: (id) => http.post(`/api/v1/projects/${encodeURIComponent(id)}/pause`).then((r) => r.data),
  resume: (id) => http.post(`/api/v1/projects/${encodeURIComponent(id)}/resume`).then((r) => r.data),
  inviteReviewer: (id, email) =>
    http.post(`/api/v1/projects/${encodeURIComponent(id)}/reviewers`, { email }).then((r) => r.data),
  syncPrs: (id) => http.post(`/api/v1/projects/${encodeURIComponent(id)}/sync-prs`).then((r) => r.data),
  remove: (id) => http.delete(`/api/v1/projects/${encodeURIComponent(id)}`).then((r) => r.data),
};

export const tasksApi = {
  list: (projectId) => http.get(`/api/v1/projects/${encodeURIComponent(projectId)}/tasks`).then((r) => r.data),
  create: (projectId, payload) =>
    http.post(`/api/v1/projects/${encodeURIComponent(projectId)}/tasks`, payload).then((r) => r.data),
  update: (projectId, taskId, payload) =>
    http
      .patch(`/api/v1/projects/${encodeURIComponent(projectId)}/tasks/${encodeURIComponent(taskId)}`, payload)
      .then((r) => r.data),
  remove: (projectId, taskId) =>
    http.delete(`/api/v1/projects/${encodeURIComponent(projectId)}/tasks/${encodeURIComponent(taskId)}`).then((r) => r.data),
  importTasks: (projectId, tasks) =>
    http.post(`/api/v1/projects/${encodeURIComponent(projectId)}/tasks/import`, { tasks }).then((r) => r.data),
  exportTasks: (projectId) =>
    http.get(`/api/v1/projects/${encodeURIComponent(projectId)}/tasks/export`).then((r) => r.data),
  generate: (projectId, payloadOrPrompt) => {
    const body = typeof payloadOrPrompt === "string" ? { prompt: payloadOrPrompt } : payloadOrPrompt;
    return http
      .post(`/api/v1/projects/${encodeURIComponent(projectId)}/tasks/generate`, body)
      .then((r) => r.data);
  },
  sync: (projectId) =>
    http.post(`/api/v1/projects/${encodeURIComponent(projectId)}/tasks/sync`).then((r) => r.data),
};

export const runsApi = {
  listAll: () => http.get("/api/v1/runs").then((r) => r.data),
  listByProject: (projectId) =>
    http.get(`/api/v1/projects/${encodeURIComponent(projectId)}/runs`).then((r) => r.data),
  create: (projectId, payload) =>
    http.post(`/api/v1/projects/${encodeURIComponent(projectId)}/runs`, payload).then((r) => r.data),
  get: (runId) => http.get(`/api/v1/runs/${encodeURIComponent(runId)}`).then((r) => r.data),
  cancel: (runId) => http.post(`/api/v1/runs/${encodeURIComponent(runId)}/cancel`).then((r) => r.data),

  /**
   * Streams live SSE logs using authenticated fetch() so JWT never appears in URL query strings.
   */
  async streamLogs(runId, { onLog, onStatus, onError, signal } = {}) {
    const token = getStoredToken();
    const url = `${BASE_URL}/api/v1/runs/${encodeURIComponent(runId)}/stream`;

    try {
      const response = await fetch(url, {
        method: "GET",
        headers: {
          Accept: "text/event-stream",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        signal,
      });

      if (!response.ok || !response.body) {
        throw new Error(`Log stream failed (HTTP ${response.status})`);
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const frames = buffer.split("\n\n");
        buffer = frames.pop() || "";

        for (const frame of frames) {
          if (!frame.trim() || frame.startsWith(":")) continue;
          let eventName = "message";
          const dataLines = [];

          for (const line of frame.split("\n")) {
            if (line.startsWith("event:")) {
              eventName = line.slice(6).trim();
            } else if (line.startsWith("data:")) {
              dataLines.push(line.slice(5).trim());
            }
          }

          if (dataLines.length === 0) continue;
          try {
            const parsed = JSON.parse(dataLines.join("\n"));
            if (eventName === "log" && onLog) onLog(parsed);
            if (eventName === "status" && onStatus) onStatus(parsed);
          } catch {
            // Ignore malformed SSE comment/heartbeat frames
          }
        }
      }
    } catch (error) {
      if (error?.name !== "AbortError" && onError) {
        onError(error);
      }
    }
  },
};

export const adminApi = {
  stats: () => http.get("/api/v1/admin/stats").then((r) => r.data),
  limits: () => http.get("/api/v1/admin/limits").then((r) => r.data),
  updateLimits: (payload) => http.patch("/api/v1/admin/limits", payload).then((r) => r.data),
  setKillSwitch: (enabled) => http.post("/api/v1/admin/kill-switch", { enabled }).then((r) => r.data),
  listProjects: () => http.get("/api/v1/admin/projects").then((r) => r.data),
  updateProject: (id, payload) =>
    http.patch(`/api/v1/admin/projects/${encodeURIComponent(id)}`, payload).then((r) => r.data),
};
