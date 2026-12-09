import axios from "axios";

const TOKEN_STORAGE_KEY = "autodev_token";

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

export const API_ORIGIN = import.meta.env.VITE_API_BASE_URL || "";

export const apiClient = axios.create({
  baseURL: `${API_ORIGIN}/api/v1`,
  withCredentials: true,
  headers: {
    "Content-Type": "application/json",
  },
});

apiClient.interceptors.request.use((config) => {
  const token = getStoredToken();
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

export function extractErrorMessage(error, fallback = "Request failed") {
  return (
    error?.response?.data?.message ||
    error?.message ||
    fallback
  );
}

export const authApi = {
  getProviders: () => apiClient.get("/auth/providers").then((r) => r.data),
  register: (data) => apiClient.post("/auth/register", data).then((r) => r.data),
  login: (data) => apiClient.post("/auth/login", data).then((r) => r.data),
  logout: () => apiClient.post("/auth/logout").then((r) => r.data),
  me: () => apiClient.get("/auth/me").then((r) => r.data),
  forgotPassword: (data) =>
    apiClient.post("/auth/forgot-password", data).then((r) => r.data),
  resetPassword: (data) =>
    apiClient.post("/auth/reset-password", data).then((r) => r.data),
  changePassword: (data) =>
    apiClient.post("/auth/change-password", data).then((r) => r.data),
  getOAuthStartUrl: (provider, mode = "login", redirect = "/dashboard") =>
    apiClient
      .get(`/auth/${provider}/start`, {
        params: { format: "json", mode, redirect },
      })
      .then((r) => r.data),
};

export const githubApi = {
  getStatus: () => apiClient.get("/github/status").then((r) => r.data),
  connectToken: (accessToken) =>
    apiClient
      .post("/github/connect-token", { accessToken })
      .then((r) => r.data),
  disconnect: () => apiClient.delete("/github/disconnect").then((r) => r.data),
};

export const reposApi = {
  list: (params = {}) =>
    apiClient.get("/repositories", { params }).then((r) => r.data),
  sync: () => apiClient.post("/repositories/sync").then((r) => r.data),
  bulkSelect: (data) =>
    apiClient.post("/repositories/bulk-select", data).then((r) => r.data),
  get: (id) => apiClient.get(`/repositories/${id}`).then((r) => r.data),
  update: (id, data) =>
    apiClient.patch(`/repositories/${id}`, data).then((r) => r.data),
  branches: (id) =>
    apiClient.get(`/repositories/${id}/branches`).then((r) => r.data),
  tree: (id, branch) =>
    apiClient
      .get(`/repositories/${id}/tree`, { params: { branch } })
      .then((r) => r.data),
  contents: (id, path, ref) =>
    apiClient
      .get(`/repositories/${id}/contents`, { params: { path, ref } })
      .then((r) => r.data),
  commits: (id, params = {}) =>
    apiClient
      .get(`/repositories/${id}/commits`, { params })
      .then((r) => r.data),
  getBacklog: (id, branch) =>
    apiClient
      .get(`/repositories/${id}/backlog`, { params: branch ? { branch } : {} })
      .then((r) => r.data),
  saveBacklog: (id, data) =>
    apiClient.put(`/repositories/${id}/backlog`, data).then((r) => r.data),
  generateBacklog: (id, data) =>
    apiClient
      .post(`/repositories/${id}/backlog/generate`, data)
      .then((r) => r.data),
  pause: (id) =>
    apiClient.post(`/repositories/${id}/pause`).then((r) => r.data),
  resume: (id) =>
    apiClient.post(`/repositories/${id}/resume`).then((r) => r.data),
};

export const tasksApi = {
  list: (params = {}) => apiClient.get("/tasks", { params }).then((r) => r.data),
  create: (data) => apiClient.post("/tasks", data).then((r) => r.data),
  get: (id, params = {}) =>
    apiClient.get(`/tasks/${id}`, { params }).then((r) => r.data),
  retry: (id) => apiClient.post(`/tasks/${id}/retry`).then((r) => r.data),
  cancel: (id) => apiClient.post(`/tasks/${id}/cancel`).then((r) => r.data),
  approveExecution: (executionId, data) =>
    apiClient
      .post(`/tasks/executions/${executionId}/approve`, data)
      .then((r) => r.data),
  retryExecution: (executionId) =>
    apiClient
      .post(`/tasks/executions/${executionId}/retry`)
      .then((r) => r.data),
  getStreamUrl: (executionId) => {
    const token = getStoredToken();
    const q = token ? `?token=${encodeURIComponent(token)}` : "";
    return `${API_ORIGIN}/api/v1/tasks/executions/${executionId}/stream${q}`;
  },
};

export const schedulesApi = {
  list: (params = {}) =>
    apiClient.get("/schedules", { params }).then((r) => r.data),
  create: (data) => apiClient.post("/schedules", data).then((r) => r.data),
  get: (id) => apiClient.get(`/schedules/${id}`).then((r) => r.data),
  pause: (id) => apiClient.post(`/schedules/${id}/pause`).then((r) => r.data),
  resume: (id) => apiClient.post(`/schedules/${id}/resume`).then((r) => r.data),
  cancel: (id) => apiClient.post(`/schedules/${id}/cancel`).then((r) => r.data),
  trigger: (id) =>
    apiClient.post(`/schedules/${id}/trigger`).then((r) => r.data),
};

export const dashboardApi = {
  overview: () => apiClient.get("/dashboard/overview").then((r) => r.data),
  analytics: () => apiClient.get("/dashboard/analytics").then((r) => r.data),
  activity: (params = {}) =>
    apiClient.get("/activity", { params }).then((r) => r.data),
};

export const adminApi = {
  overview: () => apiClient.get("/admin/overview").then((r) => r.data),
  updateLimits: (data) =>
    apiClient.patch("/admin/limits", data).then((r) => r.data),
  toggleKillSwitch: (data) =>
    apiClient.post("/admin/kill-switch", data).then((r) => r.data),
  toggleRepoActive: (repoId) =>
    apiClient
      .post(`/admin/repositories/${repoId}/toggle-active`)
      .then((r) => r.data),
  cancelExecution: (executionId) =>
    apiClient
      .post(`/admin/executions/${executionId}/cancel`)
      .then((r) => r.data),
};

export const settingsApi = {
  updateProfile: (data) =>
    apiClient.patch("/settings/profile", data).then((r) => r.data),
  updateGemini: (data) =>
    apiClient.put("/settings/gemini", data).then((r) => r.data),
  testGemini: (data = {}) =>
    apiClient.post("/settings/gemini/test", data).then((r) => r.data),
  updatePreferences: (data) =>
    apiClient.patch("/settings/preferences", data).then((r) => r.data),
  unlinkAccount: (accountId) =>
    apiClient.delete(`/settings/accounts/${accountId}`).then((r) => r.data),
};

export const notificationsApi = {
  list: (params = {}) =>
    apiClient.get("/notifications", { params }).then((r) => r.data),
  markRead: (id) =>
    apiClient.patch(`/notifications/${id}/read`).then((r) => r.data),
  markAllRead: () =>
    apiClient.patch("/notifications/read-all").then((r) => r.data),
};
