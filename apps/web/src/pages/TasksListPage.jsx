import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { BranchIcon, SparkleIcon } from "../components/common/Icons.jsx";
import Pagination from "../components/common/Pagination.jsx";
import { extractErrorMessage, tasksApi } from "../services/api.js";
import { formatRelativeTime, statusBadgeMeta } from "../utils/format.js";

const STATUS_FILTERS = [
  { key: "all", label: "All Tasks" },
  { key: "running", label: "Running" },
  { key: "awaiting_approval", label: "Ready for Review" },
  { key: "completed", label: "Completed" },
  { key: "scheduled", label: "Scheduled" },
  { key: "failed", label: "Failed" },
];

export default function TasksListPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const activeStatus = searchParams.get("status") || "all";

  const [tasks, setTasks] = useState([]);
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(12);
  const [pagination, setPagination] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    setPage(1);
  }, [activeStatus, limit]);

  useEffect(() => {
    let mounted = true;
    const load = async () => {
      try {
        const params = { page, limit };
        if (activeStatus !== "all") params.status = activeStatus;
        const res = await tasksApi.list(params);
        if (mounted) {
          setTasks(res.tasks || []);
          setPagination(res.pagination || null);
          setError("");
        }
      } catch (err) {
        if (mounted) setError(extractErrorMessage(err));
      } finally {
        if (mounted) setLoading(false);
      }
    };
    load();
    const interval = setInterval(load, 6000);
    return () => {
      mounted = false;
      clearInterval(interval);
    };
  }, [activeStatus, page, limit]);

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Tasks & Code Reviews</h1>
          <p className="page-subtitle">
            Inspect autonomous execution progress, review unified diffs, and
            approve GitHub pull requests.
          </p>
        </div>

        <Link to="/workspace" className="btn btn-primary">
          <SparkleIcon size={14} />
          <span>New AI Task</span>
        </Link>
      </div>

      <div className="tabs-bar">
        {STATUS_FILTERS.map((f) => (
          <button
            key={f.key}
            type="button"
            className={`tab-btn ${activeStatus === f.key ? "active" : ""}`}
            onClick={() =>
              setSearchParams(f.key === "all" ? {} : { status: f.key })
            }
          >
            {f.label}
          </button>
        ))}
      </div>

      {error && (
        <div
          className="panel panel-body"
          style={{ color: "var(--danger)", marginBottom: "1rem" }}
        >
          {error}
        </div>
      )}

      <div className="panel" style={{ overflowX: "auto" }}>
        {loading ? (
          <div className="empty-state">Loading tasks...</div>
        ) : tasks.length === 0 ? (
          <div className="empty-state">
            <div style={{ fontWeight: 500, color: "var(--text-primary)" }}>
              No tasks match this filter
            </div>
            <p style={{ fontSize: 13 }}>
              Describe a task in the AI Workspace to launch an autonomous run.
            </p>
            <Link to="/workspace" className="btn btn-primary">
              Create AI Task
            </Link>
          </div>
        ) : (
          <table className="data-table">
            <thead>
              <tr>
                <th>Task</th>
                <th>Repositories</th>
                <th>Mode / Priority</th>
                <th>Status</th>
                <th>Created</th>
                <th style={{ textAlign: "right" }}>Action</th>
              </tr>
            </thead>
            <tbody>
              {tasks.map((task) => {
                const badge = statusBadgeMeta(task.status);
                return (
                  <tr key={task.id}>
                    <td>
                      <Link
                        to={`/tasks/${task.id}`}
                        style={{ fontWeight: 600, color: "var(--text-primary)" }}
                      >
                        {task.title}
                      </Link>
                      <div
                        style={{
                          fontSize: 12,
                          color: "var(--text-secondary)",
                          maxWidth: 420,
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                          marginTop: 2,
                        }}
                      >
                        {task.prompt}
                      </div>
                    </td>
                    <td>
                      <div
                        style={{
                          display: "flex",
                          flexWrap: "wrap",
                          gap: 4,
                        }}
                      >
                        {(task.repositories || []).map((tr) => (
                          <span
                            key={tr.id}
                            className="badge mono"
                            style={{ fontSize: 11 }}
                          >
                            <BranchIcon size={11} />
                            <span>{tr.repoFullName}</span>
                          </span>
                        ))}
                      </div>
                    </td>
                    <td>
                      <span className="badge">{task.priority}</span>
                    </td>
                    <td>
                      <span className={badge.className}>{badge.label}</span>
                    </td>
                    <td style={{ fontSize: 12, color: "var(--text-muted)" }}>
                      {formatRelativeTime(task.createdAt)}
                    </td>
                    <td style={{ textAlign: "right" }}>
                      <Link
                        to={`/tasks/${task.id}`}
                        className="btn btn-secondary btn-sm"
                      >
                        {task.status === "awaiting_approval"
                          ? "Review & Deliver"
                          : "Inspect"}
                      </Link>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        <Pagination
          pagination={pagination}
          onPageChange={setPage}
          onLimitChange={setLimit}
        />
      </div>
    </div>
  );
}