import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { ExternalLinkIcon } from "../components/common/Icons.jsx";
import { dashboardApi, extractErrorMessage } from "../services/api.js";
import {
  formatDuration,
  formatRelativeTime,
  statusBadgeMeta,
} from "../utils/format.js";

export default function AnalyticsPage() {
  const [data, setData] = useState(null);
  const [statusFilter, setStatusFilter] = useState("all");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    (async () => {
      try {
        const res = await dashboardApi.analytics();
        setData(res);
      } catch (err) {
        setError(extractErrorMessage(err));
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  if (loading) {
    return <div className="empty-state">Loading analytics & execution metrics...</div>;
  }

  if (error) {
    return (
      <div className="panel panel-body" style={{ color: "var(--danger)" }}>
        {error}
      </div>
    );
  }

  const summary = data?.summary || {};
  const runs = (data?.recentRuns || []).filter((r) =>
    statusFilter === "all" ? true : r.status === statusFilter,
  );

  return (
    <div className="stack">
      <div className="page-header" style={{ marginBottom: 0 }}>
        <div>
          <h1 className="page-title">Analytics & Runs</h1>
          <p className="page-subtitle">
            Track autonomous success rate, retry frequency, token consumption,
            and cost per repository.
          </p>
        </div>
      </div>

      <div className="metrics-grid" style={{ marginBottom: 0 }}>
        <div className="metric-card">
          <span className="metric-label">Total Executions</span>
          <span className="metric-value">{summary.totalRuns || 0}</span>
        </div>
        <div className="metric-card">
          <span className="metric-label">Success Rate</span>
          <span className="metric-value" style={{ color: "var(--success)" }}>
            {summary.successRate || 0}%
          </span>
        </div>
        <div className="metric-card">
          <span className="metric-label">Avg Retries / Run</span>
          <span className="metric-value">{summary.avgRetries ?? 0}</span>
        </div>
        <div className="metric-card">
          <span className="metric-label">Avg Duration</span>
          <span className="metric-value">
            {formatDuration(summary.avgDurationMs)}
          </span>
        </div>
        <div className="metric-card">
          <span className="metric-label">Total Tokens</span>
          <span className="metric-value">
            {(summary.totalTokens || 0).toLocaleString()}
          </span>
        </div>
        <div className="metric-card">
          <span className="metric-label">Estimated Cost</span>
          <span className="metric-value">
            ₹{((summary.totalCostPaise || 0) / 100).toFixed(2)}
          </span>
        </div>
      </div>

      <div className="grid-2">
        <div className="panel">
          <div className="panel-header">
            <h3 style={{ fontSize: 14 }}>14-Day Execution Throughput</h3>
            <span className="badge">Daily Runs</span>
          </div>
          <div className="panel-body" style={{ height: 260 }}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data?.dailySeries || []}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(128,128,128,0.18)" />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: "#a1a1aa" }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: "#a1a1aa" }} />
                <Tooltip
                  contentStyle={{
                    background: "var(--bg-elevated)",
                    border: "1px solid var(--border-strong)",
                    borderRadius: 6,
                    fontSize: 12,
                  }}
                />
                <Bar dataKey="succeeded" stackId="a" fill="#10b981" name="Passed / Ready" />
                <Bar dataKey="failed" stackId="a" fill="#ef4444" name="Failed / Needs Human" />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="panel">
          <div className="panel-header">
            <h3 style={{ fontSize: 14 }}>Per-Repository Breakdown</h3>
            <span className="badge">{(data?.byRepository || []).length} repos</span>
          </div>
          <div style={{ overflowX: "auto" }}>
            {!data?.byRepository?.length ? (
              <div className="empty-state">No repository executions yet.</div>
            ) : (
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Repository</th>
                    <th>Runs</th>
                    <th>Passed</th>
                    <th>Tokens</th>
                    <th>Cost</th>
                  </tr>
                </thead>
                <tbody>
                  {data.byRepository.map((repo) => (
                    <tr key={repo.repository}>
                      <td className="mono" style={{ fontSize: 12 }}>{repo.repository}</td>
                      <td>{repo.totalRuns}</td>
                      <td style={{ color: "var(--success)" }}>{repo.succeeded}</td>
                      <td className="mono">{repo.tokens.toLocaleString()}</td>
                      <td className="mono">₹{(repo.costPaise / 100).toFixed(2)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      </div>

      <div className="panel">
        <div className="panel-header" style={{ flexWrap: "wrap" }}>
          <h3 style={{ fontSize: 14 }}>Execution Run History</h3>
          <select
            className="select"
            style={{ width: 190, padding: "0.28rem 0.55rem", fontSize: 12 }}
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
          >
            <option value="all">All Statuses</option>
            <option value="succeeded">Succeeded</option>
            <option value="awaiting_approval">Ready for Review</option>
            <option value="needs_human">Needs Human</option>
            <option value="failed">Failed</option>
            <option value="cancelled">Cancelled</option>
          </select>
        </div>
        <div style={{ overflowX: "auto" }}>
          {runs.length === 0 ? (
            <div className="empty-state">No execution runs match the selected filter.</div>
          ) : (
            <table className="data-table">
              <thead>
                <tr>
                  <th>Task</th>
                  <th>Repository</th>
                  <th>Status</th>
                  <th>Attempts</th>
                  <th>Duration</th>
                  <th>Tokens / Cost</th>
                  <th>PR</th>
                  <th>Started</th>
                </tr>
              </thead>
              <tbody>
                {runs.map((run) => {
                  const badge = statusBadgeMeta(run.status);
                  return (
                    <tr key={run.id}>
                      <td>
                        <Link
                          to={`/tasks/${run.taskId}?executionId=${run.id}`}
                          style={{ fontWeight: 500, color: "var(--accent)" }}
                        >
                          {run.taskTitle}
                        </Link>
                      </td>
                      <td className="mono" style={{ fontSize: 12 }}>
                        {run.repositoryFullName}
                      </td>
                      <td>
                        <span className={badge.className}>{badge.label}</span>
                      </td>
                      <td>{run.attemptCount}</td>
                      <td>{formatDuration(run.durationMs)}</td>
                      <td className="mono" style={{ fontSize: 12 }}>
                        {run.totalTokens.toLocaleString()} · ₹
                        {(run.costPaise / 100).toFixed(2)}
                      </td>
                      <td>
                        {run.prUrl ? (
                          <a
                            href={run.prUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="badge badge-success"
                          >
                            <span>PR #{run.prNumber}</span>
                            <ExternalLinkIcon size={11} />
                          </a>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td style={{ fontSize: 12, color: "var(--text-muted)" }}>
                        {formatRelativeTime(run.createdAt)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}
