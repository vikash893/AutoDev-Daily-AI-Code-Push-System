import { useCallback, useEffect, useState } from "react";
import { ShieldIcon } from "../components/common/Icons.jsx";
import { useToast } from "../context/AuthContext.jsx";
import { adminApi, extractErrorMessage } from "../services/api.js";
import { formatRelativeTime, statusBadgeMeta } from "../utils/format.js";

export default function AdminPage() {
  const { notify } = useToast();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [pauseReason, setPauseReason] = useState("");
  const [limits, setLimits] = useState({
    maxConcurrentRuns: 2,
    maxFilesPerRun: 20,
    maxLinesPerRun: 2000,
    maxRetriesAllowed: 2,
    dailyBudgetPaise: 5000,
  });
  const [savingLimits, setSavingLimits] = useState(false);

  const loadAdmin = useCallback(async () => {
    try {
      const res = await adminApi.overview();
      setData(res);
      if (res.config) {
        setLimits({
          maxConcurrentRuns: res.config.maxConcurrentRuns ?? 2,
          maxFilesPerRun: res.config.maxFilesPerRun ?? 20,
          maxLinesPerRun: res.config.maxLinesPerRun ?? 2000,
          maxRetriesAllowed: res.config.maxRetriesAllowed ?? 2,
          dailyBudgetPaise: res.config.dailyBudgetPaise ?? 5000,
        });
      }
      setError("");
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAdmin();
  }, [loadAdmin]);

  const handleToggleKillSwitch = async () => {
    const currentlyPaused = Boolean(data?.config?.globalPaused);
    if (!currentlyPaused && !window.confirm("Activate global kill switch and pause all autonomous executions?")) {
      return;
    }
    try {
      await adminApi.toggleKillSwitch({
        paused: !currentlyPaused,
        reason: pauseReason,
      });
      notify(
        !currentlyPaused
          ? "Global kill switch activated — all runs paused"
          : "Global kill switch deactivated",
        !currentlyPaused ? "error" : "success",
      );
      await loadAdmin();
    } catch (err) {
      notify(extractErrorMessage(err), "error");
    }
  };

  const handleSaveLimits = async (e) => {
    e.preventDefault();
    setSavingLimits(true);
    try {
      await adminApi.updateLimits(limits);
      notify("Platform-wide limits updated", "success");
      await loadAdmin();
    } catch (err) {
      notify(extractErrorMessage(err), "error");
    } finally {
      setSavingLimits(false);
    }
  };

  const handleToggleRepo = async (repoId) => {
    try {
      await adminApi.toggleRepoActive(repoId);
      notify("Repository execution status updated", "info");
      await loadAdmin();
    } catch (err) {
      notify(extractErrorMessage(err), "error");
    }
  };

  const handleCancelExec = async (execId) => {
    try {
      await adminApi.cancelExecution(execId);
      notify("Execution cancelled", "info");
      await loadAdmin();
    } catch (err) {
      notify(extractErrorMessage(err), "error");
    }
  };

  if (loading) {
    return <div className="empty-state">Loading admin controls...</div>;
  }

  if (error) {
    return (
      <div className="panel panel-body" style={{ color: "var(--danger)" }}>
        {error}
      </div>
    );
  }

  const globalPaused = Boolean(data?.config?.globalPaused);
  const stats = data?.stats || {};

  return (
    <div className="stack">
      <div className="page-header" style={{ marginBottom: 0 }}>
        <div>
          <h1 className="page-title">Platform Administration</h1>
          <p className="page-subtitle">
            Global execution limits, repository health, queue depth, and
            emergency kill switch.
          </p>
        </div>

        <button
          type="button"
          className={`btn ${globalPaused ? "btn-accent" : "btn-danger"}`}
          onClick={handleToggleKillSwitch}
        >
          <ShieldIcon size={15} />
          <span>{globalPaused ? "Resume All Runs" : "Emergency Kill Switch"}</span>
        </button>
      </div>

      {globalPaused && (
        <div
          className="panel panel-body row-between"
          style={{
            background: "var(--danger-soft)",
            borderColor: "rgba(239,68,68,0.45)",
            color: "var(--danger)",
          }}
        >
          <div>
            <strong>GLOBAL KILL SWITCH ACTIVE:</strong> All scheduled ticks and
            queued autonomous executions are paused.
            {data?.config?.pausedReason ? ` (${data.config.pausedReason})` : ""}
          </div>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={handleToggleKillSwitch}
          >
            Resume Platform
          </button>
        </div>
      )}

      <div className="metrics-grid" style={{ marginBottom: 0 }}>
        <div className="metric-card">
          <span className="metric-label">Users</span>
          <span className="metric-value">{stats.usersCount || 0}</span>
        </div>
        <div className="metric-card">
          <span className="metric-label">Connected Repos</span>
          <span className="metric-value">{stats.repositoriesCount || 0}</span>
        </div>
        <div className="metric-card">
          <span className="metric-label">Queue Depth</span>
          <span className="metric-value">{stats.queuedCount || 0}</span>
        </div>
        <div className="metric-card">
          <span className="metric-label">Running Now</span>
          <span className="metric-value">{stats.runningCount || 0}</span>
        </div>
        <div className="metric-card">
          <span className="metric-label">Active Schedules</span>
          <span className="metric-value">{stats.activeSchedulesCount || 0}</span>
        </div>
      </div>

      <div className="panel">
        <div className="panel-header">
          <h3 style={{ fontSize: 14 }}>Global Safety & Resource Limits</h3>
        </div>
        <form onSubmit={handleSaveLimits} className="panel-body stack">
          <div className="metrics-grid" style={{ marginBottom: 0 }}>
            <div className="field">
              <label className="field-label">Max Concurrent Runs</label>
              <input
                type="number"
                className="input"
                min={1}
                max={20}
                value={limits.maxConcurrentRuns}
                onChange={(e) =>
                  setLimits((p) => ({ ...p, maxConcurrentRuns: Number(e.target.value) }))
                }
              />
            </div>
            <div className="field">
              <label className="field-label">Max Files / Run</label>
              <input
                type="number"
                className="input"
                min={1}
                max={100}
                value={limits.maxFilesPerRun}
                onChange={(e) =>
                  setLimits((p) => ({ ...p, maxFilesPerRun: Number(e.target.value) }))
                }
              />
            </div>
            <div className="field">
              <label className="field-label">Max Changed Lines / Run</label>
              <input
                type="number"
                className="input"
                min={50}
                max={20000}
                value={limits.maxLinesPerRun}
                onChange={(e) =>
                  setLimits((p) => ({ ...p, maxLinesPerRun: Number(e.target.value) }))
                }
              />
            </div>
            <div className="field">
              <label className="field-label">Daily Budget (Paise)</label>
              <input
                type="number"
                className="input"
                min={100}
                value={limits.dailyBudgetPaise}
                onChange={(e) =>
                  setLimits((p) => ({ ...p, dailyBudgetPaise: Number(e.target.value) }))
                }
              />
            </div>
          </div>

          <div className="row-between" style={{ flexWrap: "wrap" }}>
            <input
              type="text"
              className="input"
              style={{ maxWidth: 380 }}
              placeholder="Optional emergency pause reason..."
              value={pauseReason}
              onChange={(e) => setPauseReason(e.target.value)}
            />
            <button
              type="submit"
              className="btn btn-primary"
              disabled={savingLimits}
            >
              {savingLimits ? "Saving..." : "Save Global Limits"}
            </button>
          </div>
        </form>
      </div>

      <div className="panel">
        <div className="panel-header">
          <h3 style={{ fontSize: 14 }}>All Projects & Health</h3>
        </div>
        <div style={{ overflowX: "auto" }}>
          <table className="data-table">
            <thead>
              <tr>
                <th>Repository</th>
                <th>Owner</th>
                <th>Language</th>
                <th>Status</th>
                <th style={{ textAlign: "right" }}>Action</th>
              </tr>
            </thead>
            <tbody>
              {(data?.repositories || []).map((r) => (
                <tr key={r.id}>
                  <td className="mono" style={{ fontSize: 12 }}>{r.fullName}</td>
                  <td style={{ fontSize: 12.5 }}>{r.ownerEmail}</td>
                  <td>{r.language || "—"}</td>
                  <td>
                    <span className={r.active ? "badge badge-success" : "badge badge-danger"}>
                      {r.active ? "active" : "paused"}
                    </span>
                  </td>
                  <td style={{ textAlign: "right" }}>
                    <button
                      type="button"
                      className={`btn btn-sm ${r.active ? "btn-danger" : "btn-secondary"}`}
                      onClick={() => handleToggleRepo(r.id)}
                    >
                      {r.active ? "Pause Project" : "Resume"}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="panel">
        <div className="panel-header">
          <h3 style={{ fontSize: 14 }}>Recent Platform Executions</h3>
        </div>
        <div style={{ overflowX: "auto" }}>
          <table className="data-table">
            <thead>
              <tr>
                <th>Task</th>
                <th>User</th>
                <th>Repository</th>
                <th>Status</th>
                <th>Created</th>
                <th style={{ textAlign: "right" }}>Action</th>
              </tr>
            </thead>
            <tbody>
              {(data?.recentExecutions || []).map((ex) => {
                const badge = statusBadgeMeta(ex.status);
                const canCancel = ["queued", "analyzing", "generating", "reviewing", "testing", "fixing"].includes(ex.status);
                return (
                  <tr key={ex.id}>
                    <td>{ex.taskTitle}</td>
                    <td style={{ fontSize: 12 }}>{ex.userEmail}</td>
                    <td className="mono" style={{ fontSize: 12 }}>{ex.repositoryFullName}</td>
                    <td>
                      <span className={badge.className}>{badge.label}</span>
                    </td>
                    <td style={{ fontSize: 12, color: "var(--text-muted)" }}>
                      {formatRelativeTime(ex.createdAt)}
                    </td>
                    <td style={{ textAlign: "right" }}>
                      {canCancel ? (
                        <button
                          type="button"
                          className="btn btn-danger btn-sm"
                          onClick={() => handleCancelExec(ex.id)}
                        >
                          Cancel
                        </button>
                      ) : (
                        "—"
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
