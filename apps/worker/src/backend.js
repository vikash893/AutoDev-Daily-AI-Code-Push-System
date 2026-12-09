export function createBackendClient(config, fetchImpl = fetch) {
  const baseUrl = `${config.apiUrl}${config.apiPrefix.replace(/\/$/, "")}`;

  async function request(path, options = {}) {
    const url = new URL(`${baseUrl}/${path.replace(/^\//, "")}`);
    const controller = new AbortController();
    const timeout = setTimeout(
      () => controller.abort(),
      options.timeoutMs || 15000,
    );
    let response;
    try {
      response = await fetchImpl(url, {
        method: options.method || "GET",
        headers: {
          authorization: `Bearer ${config.serviceToken}`,
          accept: "application/json",
          ...(options.body === undefined
            ? {}
            : { "content-type": "application/json" }),
        },
        body:
          options.body === undefined ? undefined : JSON.stringify(options.body),
        signal: controller.signal,
      });
    } catch (error) {
      if (error.name === "AbortError") {
        throw new Error(
          `Backend request timed out: ${options.method || "GET"} ${path}`,
        );
      }
      throw new Error(`Backend request failed: ${error.message}`, {
        cause: error,
      });
    } finally {
      clearTimeout(timeout);
    }

    if (response.status === 204) return null;
    const text = await response.text();
    let payload;
    if (text) {
      try {
        payload = JSON.parse(text);
      } catch {
        throw new Error(`Backend returned invalid JSON (${response.status})`);
      }
    }
    if (!response.ok) {
      const message =
        typeof payload?.message === "string"
          ? payload.message
          : response.statusText;
      throw new Error(
        `Backend request failed (${response.status}): ${message}`,
      );
    }
    return payload;
  }

  return {
    request,
    claimTask: (projectId, taskId, source = "schedule") =>
      request(
        `/projects/${encodeURIComponent(projectId)}/tasks/${encodeURIComponent(taskId)}/claim`,
        {
          method: "POST",
          body: { source },
        },
      ),
    updateRun: (runId, status, details = {}) =>
      request(`/runs/${encodeURIComponent(runId)}`, {
        method: "PATCH",
        body: { status, ...details },
      }),
    getActiveProjects: () => request("/projects/active"),
    getEligibleTasks: (projectId) =>
      request(`/projects/${encodeURIComponent(projectId)}/tasks/eligible`),
    emitLog: (runId, event) =>
      request(`/runs/${encodeURIComponent(runId)}/logs`, {
        method: "POST",
        body: event,
      }),
  };
}
