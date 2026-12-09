import { useState } from "react";
import { ExternalLink, RefreshCw, Square, Terminal } from "lucide-react";
import toast from "react-hot-toast";
import { formatDuration, statusClass } from "../components/logs/RunLogDrawer.jsx";
import { getApiErrorMessage, runsApi } from "../services/api.js";

const STATUS_FILTERS = ["all", "queued", "running", "succeeded", "failed", "needs_human", "cancelled"];

export default function RunsPage({ runs, search, onRefresh, onSelectRun }) {
  const [statusFilter, setStatusFilter] = useState("all");

  const filtered = runs.filter((run) => {
    if (statusFilter !== "all" && run.status !== statusFilter) return false;
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      run.id.toLowerCase().includes(q) ||
      String(run.taskId || "").toLowerCase().includes(q) ||
      String(run.projectName || "").toLowerCase().includes(q)
    );
  });

  async function handleCancel(e, runId) {
    e.stopPropagation();
    try {
      await runsApi.cancel(runId);
      toast.success("Run cancelled");
      onRefresh();
    } catch (err) {
      toast.error(getApiErrorMessage(err, "Failed to cancel run"));
    }
  }

  return (
    <div>
      <div className="page-heading">
        <div>
          <h1>Worker Runs</h1>
          <p>Track execution status, retries, pull requests, and inspect real-time SSE logs.</p>
        </div>
        <button className="secondary-button" onClick={onRefresh}>
          <RefreshCw size={15} /> Refresh
        </button>
      </div>

      <div className="filter-pills">
        {STATUS_FILTERS.map((st) => (
          <button
            key={st}
            className={`pill-btn ${statusFilter === st ? "active" : ""}`}
            onClick={() => setStatusFilter(st)}
          >
            {st.replace("_", " ")}
          </button>
        ))}
      </div>

      <div className="panel">
        {filtered.length === 0 ? (
          <div className="empty-state">
            <Terminal size={24} />
            <p>No runs match the current filter.</p>
          </div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Run ID</th>
                  <th>Task / Project</th>
                  <th>Trigger</th>
                  <th>Status</th>
                  <th>Retries</th>
                  <th>Duration</th>
                  <th>Cost</th>
                  <th>PR</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((run) => {
                  const isActive = run.status === "queued" || run.status === "running";
                  return (
                    <tr key={run.id} className="clickable-row" onClick={() => onSelectRun(run.id)}>
                      <td className="run-id">#{run.id.slice(-6)}</td>
                      <td>
                        <span className="task-name">{run.taskId}</span>
                        <span className="project-name">{run.projectName || run.projectId}</span>
                      </td>
                      <td>{run.trigger}</td>
                      <td>
                        <span className={`status ${statusClass(run.status)}`}>
                          <i /> {run.status}
                        </span>
                      </td>
                      <td>{run.retriesUsed ?? 0}</td>
                      <td>{formatDuration(run.duration)}</td>
                      <td className="run-cost">{run.costPaise ?? 0} p</td>
                      <td>
                        {run.prUrl ? (
                          <a
                            className="inline-pr-link"
                            href={run.prUrl}
                            target="_blank"
                            rel="noreferrer"
                            onClick={(e) => e.stopPropagation()}
                          >
                            PR #{run.prNumber || ""} <ExternalLink size={11} />
                          </a>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td>
                        <div className="row-actions">
                          <button
                            className="secondary-button small"
                            onClick={(e) => {
                              e.stopPropagation();
                              onSelectRun(run.id);
                            }}
                          >
                            <Terminal size={13} /> Logs
                          </button>
                          {isActive && (
                            <button className="danger-button small" onClick={(e) => handleCancel(e, run.id)}>
                              <Square size={12} />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
