import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  ClockIcon,
  GitHubIcon,
  RepoIcon,
  SparkleIcon,
} from "../components/common/Icons.jsx";
import ConnectGitHubModal from "../components/github/ConnectGitHubModal.jsx";
import { dashboardApi, extractErrorMessage } from "../services/api.js";
import { formatRelativeTime, statusBadgeMeta } from "../utils/format.js";

export default function DashboardPage() {
  const navigate = useNavigate();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [quickPrompt, setQuickPrompt] = useState("");
  const [connectModalOpen, setConnectModalOpen] = useState(false);

  const loadDashboard = async () => {
    try {
      const res = await dashboardApi.overview();
      setData(res);
      setError("");
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadDashboard();
    const interval = setInterval(loadDashboard, 10000);
    return () => clearInterval(interval);
  }, []);

  const handleQuickStart = (e) => {
    e.preventDefault();
    const query = quickPrompt.trim()
      ? `?prompt=${encodeURIComponent(quickPrompt.trim())}`
      : "";
    navigate(`/workspace${query}`);
  };

  const stats = data?.stats || {
    connectedRepositories: 0,
    activeTasks: 0,
    awaitingApproval: 0,
    completedTasks: 0,
    failedTasks: 0,
    scheduledTasks: 0,
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Overview</h1>
          <p className="page-subtitle">
            Monitor connected repositories, autonomous agent executions, and
            scheduled deliveries.
          </p>
        </div>

        <div className="row">
          {!data?.githubConnected && (
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => setConnectModalOpen(true)}
            >
              <GitHubIcon size={15} />
              <span>Connect GitHub</span>
            </button>
          )}
          <Link to="/workspace" className="btn btn-primary">
            <SparkleIcon size={14} />
            <span>Create Task</span>
          </Link>
        </div>
      </div>

      {error && (
        <div
          className="panel panel-body"
          style={{
            marginBottom: "1rem",
            color: "var(--danger)",
            borderColor: "rgba(239,68,68,0.35)",
          }}
        >
          {error}
        </div>
      )}

      {!loading && !data?.githubConnected && (
        <div
          className="panel panel-body row-between"
          style={{
            marginBottom: "1.25rem",
            borderColor: "rgba(59,130,246,0.35)",
            background: "var(--accent-soft)",
            flexWrap: "wrap",
          }}
        >
          <div className="row" style={{ gap: "0.75rem" }}>
            <GitHubIcon size={20} />
            <div>
              <div style={{ fontWeight: 600 }}>
                Connect your GitHub account to load repositories
              </div>
              <div style={{ fontSize: 12.5, color: "var(--text-secondary)" }}>
                Link via GitHub OAuth or a Personal Access Token to inspect code
                and open verified pull requests.
              </div>
            </div>
          </div>
          <button
            type="button"
            className="btn btn-accent"
            onClick={() => setConnectModalOpen(true)}
          >
            Connect GitHub Now
          </button>
        </div>
      )}

      {/* Metrics Strip */}
      <div className="metrics-grid">
        <Link to="/repositories" className="metric-card">
          <span className="metric-label">
            <span>Connected Repos</span>
            <RepoIcon size={14} />
          </span>
          <span className="metric-value">{stats.connectedRepositories}</span>
        </Link>

        <Link to="/tasks?status=running" className="metric-card">
          <span className="metric-label">Active Tasks</span>
          <span className="metric-value">{stats.activeTasks}</span>
        </Link>

        <Link to="/tasks?status=awaiting_approval" className="metric-card">
          <span className="metric-label">Ready for Review</span>
          <span
            className="metric-value"
            style={{
              color:
                stats.awaitingApproval > 0
                  ? "var(--warning)"
                  : "var(--text-primary)",
            }}
          >
            {stats.awaitingApproval}
          </span>
        </Link>

        <Link to="/tasks?status=completed" className="metric-card">
          <span className="metric-label">Completed Tasks</span>
          <span className="metric-value">{stats.completedTasks}</span>
        </Link>

        <Link to="/tasks?status=failed" className="metric-card">
          <span className="metric-label">Failed Tasks</span>
          <span className="metric-value">{stats.failedTasks}</span>
        </Link>

        <Link to="/scheduler" className="metric-card">
          <span className="metric-label">
            <span>Scheduled Tasks</span>
            <ClockIcon size={14} />
          </span>
          <span className="metric-value">{stats.scheduledTasks}</span>
        </Link>
      </div>

      {/* Quick Task Creation Composer */}
      <div className="panel" style={{ marginBottom: "1.5rem" }}>
        <div className="panel-header">
          <div className="row">
            <SparkleIcon size={15} />
            <span style={{ fontWeight: 600, fontSize: 13.5 }}>
              Quick Task Creation
            </span>
          </div>
          <span style={{ fontSize: 12, color: "var(--text-muted)" }}>
            Gemini AI Engineer + Independent Reviewer
          </span>
        </div>
        <form onSubmit={handleQuickStart} className="panel-body row" style={{ gap: "0.75rem", flexWrap: "wrap" }}>
          <input
            type="text"
            className="input"
            style={{ flex: 1, minWidth: 240 }}
            placeholder="Describe what Gemini should implement (e.g., 'Add responsive login page and unit tests')..."
            value={quickPrompt}
            onChange={(e) => setQuickPrompt(e.target.value)}
          />
          <button type="submit" className="btn btn-primary">
            Configure in AI Workspace →
          </button>
        </form>
      </div>

      <div className="grid-2">
        {/* Recent Agent Executions */}
        <div className="panel">
          <div className="panel-header">
            <h3 style={{ fontSize: 14 }}>Recent Executions</h3>
            <Link to="/tasks" className="btn btn-ghost btn-sm">
              View all
            </Link>
          </div>
          <div>
            {!data?.recentExecutions?.length ? (
              <div className="empty-state">
                <p>No executions yet. Create your first coding task.</p>
              </div>
            ) : (
              data.recentExecutions.map((ex) => {
                const badge = statusBadgeMeta(ex.status);
                return (
                  <Link
                    key={ex.id}
                    to={`/tasks/${ex.taskId}?executionId=${ex.id}`}
                    className="row-between"
                    style={{
                      padding: "0.75rem 1.125rem",
                      borderBottom: "1px solid var(--border)",
                    }}
                  >
                    <div style={{ minWidth: 0 }}>
                      <div
                        style={{
                          fontWeight: 500,
                          fontSize: 13,
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                        }}
                      >
                        {ex.taskTitle}
                      </div>
                      <div
                        className="mono"
                        style={{ fontSize: 11.5, color: "var(--text-muted)" }}
                      >
                        {ex.repositoryFullName} · {ex.currentStep} ·{" "}
                        {formatRelativeTime(ex.createdAt)}
                      </div>
                    </div>
                    <span className={badge.className}>{badge.label}</span>
                  </Link>
                );
              })
            )}
          </div>
        </div>

        {/* Upcoming Schedules & Recent Activity */}
        <div className="stack">
          <div className="panel">
            <div className="panel-header">
              <h3 style={{ fontSize: 14 }}>Upcoming Scheduled Runs</h3>
              <Link to="/scheduler" className="btn btn-ghost btn-sm">
                Manage
              </Link>
            </div>
            <div>
              {!data?.upcomingSchedules?.length ? (
                <div className="empty-state" style={{ padding: "1.5rem" }}>
                  <p style={{ fontSize: 12.5 }}>No active schedules configured.</p>
                </div>
              ) : (
                data.upcomingSchedules.map((s) => (
                  <div
                    key={s.id}
                    className="row-between"
                    style={{
                      padding: "0.7rem 1.125rem",
                      borderBottom: "1px solid var(--border)",
                    }}
                  >
                    <div>
                      <div style={{ fontWeight: 500, fontSize: 13 }}>
                        {s.name}
                      </div>
                      <div style={{ fontSize: 11.5, color: "var(--text-muted)" }}>
                        Every {s.intervalValue} {s.intervalUnit}
                      </div>
                    </div>
                    <span className="badge badge-info">
                      Next {formatRelativeTime(s.nextRunAt)}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="panel">
            <div className="panel-header">
              <h3 style={{ fontSize: 14 }}>Recent Activity</h3>
            </div>
            <div>
              {!data?.recentActivity?.length ? (
                <div className="empty-state" style={{ padding: "1.5rem" }}>
                  <p style={{ fontSize: 12.5 }}>Activity audit events appear here.</p>
                </div>
              ) : (
                data.recentActivity.slice(0, 6).map((act) => (
                  <div
                    key={act.id}
                    className="row-between"
                    style={{
                      padding: "0.65rem 1.125rem",
                      borderBottom: "1px solid var(--border)",
                      fontSize: 12.5,
                    }}
                  >
                    <span style={{ color: "var(--text-secondary)" }}>
                      {act.description}
                    </span>
                    <span
                      style={{
                        fontSize: 11,
                        color: "var(--text-muted)",
                        flexShrink: 0,
                      }}
                    >
                      {formatRelativeTime(act.createdAt)}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>

      <ConnectGitHubModal
        open={connectModalOpen}
        onClose={() => setConnectModalOpen(false)}
        onConnected={loadDashboard}
      />
    </div>
  );
}