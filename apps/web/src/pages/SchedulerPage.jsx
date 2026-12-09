import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ClockIcon, RefreshIcon, SparkleIcon } from "../components/common/Icons.jsx";
import Pagination from "../components/common/Pagination.jsx";
import { useToast } from "../context/AuthContext.jsx";
import {
  extractErrorMessage,
  schedulesApi,
  tasksApi,
} from "../services/api.js";
import {
  formatDateTime,
  formatRelativeTime,
  statusBadgeMeta,
} from "../utils/format.js";

export default function SchedulerPage() {
  const { notify } = useToast();
  const [schedules, setSchedules] = useState([]);
  const [tasks, setTasks] = useState([]);
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(10);
  const [pagination, setPagination] = useState(null);
  const [loading, setLoading] = useState(true);
  const [createOpen, setCreateOpen] = useState(false);
  const [expandedId, setExpandedId] = useState("");

  // New schedule modal form
  const [taskId, setTaskId] = useState("");
  const [name, setName] = useState("");
  const [intervalValue, setIntervalValue] = useState(30);
  const [intervalUnit, setIntervalUnit] = useState("minutes");
  const [startDate, setStartDate] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const loadSchedules = useCallback(async () => {
    try {
      const [schedRes, tasksRes] = await Promise.all([
        schedulesApi.list({ page, limit }),
        tasksApi.list({ all: "true" }),
      ]);
      setSchedules(schedRes.schedules || []);
      setPagination(schedRes.pagination || null);
      const allTasks = tasksRes.tasks || [];
      setTasks(allTasks);
      if (!taskId && allTasks[0]) {
        setTaskId(allTasks[0].id);
      }
    } catch (err) {
      notify(extractErrorMessage(err), "error");
    } finally {
      setLoading(false);
    }
  }, [notify, taskId, page, limit]);

  useEffect(() => {
    loadSchedules();
    const timer = setInterval(loadSchedules, 10000);
    return () => clearInterval(timer);
  }, [loadSchedules]);

  const handleAction = async (actionFn, successMsg) => {
    try {
      await actionFn();
      notify(successMsg, "success");
      await loadSchedules();
    } catch (err) {
      notify(extractErrorMessage(err), "error");
    }
  };

  const handleCreateSchedule = async (e) => {
    e.preventDefault();
    if (!taskId) return;
    setSubmitting(true);
    try {
      const targetTask = tasks.find((t) => t.id === taskId);
      await schedulesApi.create({
        taskId,
        name: name.trim() || `${targetTask?.title || "Task"} Schedule`,
        intervalValue: Number(intervalValue),
        intervalUnit,
        startDate: startDate || undefined,
      });
      notify("Persistent schedule created", "success");
      setCreateOpen(false);
      setName("");
      await loadSchedules();
    } catch (err) {
      notify(extractErrorMessage(err), "error");
    } finally {
      setSubmitting(false);
    }
  };

  const handleRetryFailedExec = async (executionId) => {
    try {
      await tasksApi.retryExecution(executionId);
      notify("Queued retry for failed scheduled execution", "success");
      await loadSchedules();
    } catch (err) {
      notify(extractErrorMessage(err), "error");
    }
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Persistent Task Scheduler</h1>
          <p className="page-subtitle">
            Automate recurring intervals (minutes, hours, days) and multi-day
            roadmaps. Every scheduled run prepares verified changes for your
            review.
          </p>
        </div>

        <div className="row">
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => setCreateOpen(true)}
            disabled={tasks.length === 0}
          >
            <ClockIcon size={14} />
            <span>Schedule Existing Task</span>
          </button>
          <Link to="/workspace" className="btn btn-primary">
            <SparkleIcon size={14} />
            <span>New Scheduled Task</span>
          </Link>
        </div>
      </div>

      {loading ? (
        <div className="empty-state panel">Loading schedules...</div>
      ) : schedules.length === 0 ? (
        <div className="empty-state panel">
          <ClockIcon size={24} />
          <div style={{ fontWeight: 500, color: "var(--text-primary)" }}>
            No task schedules configured yet
          </div>
          <p style={{ fontSize: 13, maxWidth: 440 }}>
            Create a recurring schedule (e.g., every 30 minutes) or a phased
            multi-day development roadmap in the AI Task Workspace.
          </p>
          <Link to="/workspace" className="btn btn-primary">
            Configure Schedule in Workspace
          </Link>
        </div>
      ) : (
        <div className="stack">
          {schedules.map((sched) => {
            const badge = statusBadgeMeta(sched.status);
            const isExpanded = expandedId === sched.id;
            return (
              <div key={sched.id} className="panel">
                <div className="panel-header" style={{ flexWrap: "wrap" }}>
                  <div>
                    <div className="row">
                      <h3 style={{ fontSize: 15 }}>{sched.name}</h3>
                      <span className={badge.className}>{badge.label}</span>
                      <span className="badge">
                        Every {sched.intervalValue} {sched.intervalUnit}
                      </span>
                      {sched.scheduleType === "roadmap" && (
                        <span className="badge badge-info">
                          Stage {Math.min((sched.currentStageIndex || 0) + 1, sched.stages?.length || 1)}/
                          {sched.stages?.length || 1}
                        </span>
                      )}
                    </div>
                    <div
                      style={{
                        fontSize: 12,
                        color: "var(--text-secondary)",
                        marginTop: 4,
                      }}
                    >
                      Next execution:{" "}
                      <strong>
                        {sched.status === "active"
                          ? `${formatDateTime(sched.nextRunAt)} (${formatRelativeTime(sched.nextRunAt)})`
                          : "—"}
                      </strong>{" "}
                      · Previous execution:{" "}
                      <strong>{formatDateTime(sched.lastRunAt)}</strong> · Total
                      runs: <strong>{sched.runCount || 0}</strong>
                    </div>
                  </div>

                  <div className="row" style={{ flexWrap: "wrap" }}>
                    {sched.status === "active" && (
                      <>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() =>
                            handleAction(
                              () => schedulesApi.trigger(sched.id),
                              "Triggered immediate scheduled run",
                            )
                          }
                        >
                          Run Now
                        </button>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() =>
                            handleAction(
                              () => schedulesApi.pause(sched.id),
                              "Schedule paused",
                            )
                          }
                        >
                          Pause
                        </button>
                      </>
                    )}

                    {sched.status === "paused" && (
                      <button
                        type="button"
                        className="btn btn-accent btn-sm"
                        onClick={() =>
                          handleAction(
                            () => schedulesApi.resume(sched.id),
                            "Schedule resumed",
                          )
                        }
                      >
                        Resume
                      </button>
                    )}

                    {["active", "paused"].includes(sched.status) && (
                      <button
                        type="button"
                        className="btn btn-danger btn-sm"
                        onClick={() =>
                          handleAction(
                            () => schedulesApi.cancel(sched.id),
                            "Schedule cancelled",
                          )
                        }
                      >
                        Cancel
                      </button>
                    )}

                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() =>
                        setExpandedId(isExpanded ? "" : sched.id)
                      }
                    >
                      {isExpanded
                        ? "Hide History"
                        : `History (${sched.executions?.length || 0})`}
                    </button>
                  </div>
                </div>

                {isExpanded && (
                  <div className="panel-body stack">
                    {sched.stages?.length > 0 && (
                      <div>
                        <div className="field-label" style={{ marginBottom: 6 }}>
                          Phased Roadmap Stages
                        </div>
                        <div className="stack" style={{ gap: 6 }}>
                          {sched.stages.map((st) => (
                            <div
                              key={st.stepNumber}
                              className="row-between panel"
                              style={{
                                padding: "0.55rem 0.85rem",
                                background: "var(--bg-canvas)",
                              }}
                            >
                              <span style={{ fontSize: 12.5 }}>
                                <strong>Stage {st.stepNumber}:</strong>{" "}
                                {st.title}
                              </span>
                              <span
                                className={
                                  st.completed
                                    ? "badge badge-success"
                                    : "badge"
                                }
                              >
                                {st.completed ? "Executed" : "Upcoming"}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {sched.upcomingRuns?.length > 0 && (
                      <div>
                        <div className="field-label" style={{ marginBottom: 6 }}>
                          Upcoming Scheduled Windows
                        </div>
                        <div className="row" style={{ flexWrap: "wrap" }}>
                          {sched.upcomingRuns.map((u, idx) => (
                            <span key={idx} className="badge badge-info">
                              {formatDateTime(u.scheduledAt)}
                              {u.stageTitle ? ` · ${u.stageTitle}` : ""}
                            </span>
                          ))}
                        </div>
                      </div>
                    )}

                    <div>
                      <div className="field-label" style={{ marginBottom: 6 }}>
                        Execution History
                      </div>
                      {!sched.executions?.length ? (
                        <div style={{ fontSize: 12.5, color: "var(--text-muted)" }}>
                          No executions triggered by this schedule yet.
                        </div>
                      ) : (
                        <table className="data-table">
                          <thead>
                            <tr>
                              <th>Timestamp</th>
                              <th>Repository</th>
                              <th>Milestone</th>
                              <th>Status</th>
                              <th style={{ textAlign: "right" }}>Actions</th>
                            </tr>
                          </thead>
                          <tbody>
                            {sched.executions.map((ex) => {
                              const exBadge = statusBadgeMeta(ex.status);
                              return (
                                <tr key={ex.id}>
                                  <td>{formatDateTime(ex.createdAt)}</td>
                                  <td className="mono">{ex.repositoryName}</td>
                                  <td>{ex.scheduleStageTitle || "Recurring Run"}</td>
                                  <td>
                                    <span className={exBadge.className}>
                                      {exBadge.label}
                                    </span>
                                  </td>
                                  <td style={{ textAlign: "right" }}>
                                    <div
                                      className="row"
                                      style={{ justifyContent: "flex-end" }}
                                    >
                                      {["failed", "needs_human"].includes(
                                        ex.status,
                                      ) && (
                                        <button
                                          type="button"
                                          className="btn btn-secondary btn-sm"
                                          onClick={() =>
                                            handleRetryFailedExec(ex.id)
                                          }
                                        >
                                          <RefreshIcon size={12} />
                                          <span>Retry</span>
                                        </button>
                                      )}
                                      <Link
                                        to={`/tasks/${ex.taskId}?executionId=${ex.id}`}
                                        className="btn btn-secondary btn-sm"
                                      >
                                        Inspect Diff
                                      </Link>
                                    </div>
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
          <div className="panel">
            <Pagination
              pagination={pagination}
              onPageChange={setPage}
              onLimitChange={(next) => {
                setLimit(next);
                setPage(1);
              }}
            />
          </div>
        </div>
      )}

      {createOpen && (
        <div className="modal-backdrop" onClick={() => setCreateOpen(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="panel-header">
              <h3 style={{ fontSize: 15 }}>Attach Recurring Schedule</h3>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setCreateOpen(false)}
              >
                Close
              </button>
            </div>
            <form onSubmit={handleCreateSchedule} className="panel-body stack">
              <div className="field">
                <label className="field-label">Select Task</label>
                <select
                  className="select"
                  value={taskId}
                  onChange={(e) => setTaskId(e.target.value)}
                  required
                >
                  {tasks.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.title}
                    </option>
                  ))}
                </select>
              </div>

              <div className="field">
                <label className="field-label">Schedule Name</label>
                <input
                  type="text"
                  className="input"
                  placeholder="e.g., Every 30m Automated Lint & Test Improvements"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </div>

              <div className="field">
                <label className="field-label">Repeat Interval</label>
                <div className="row">
                  <input
                    type="number"
                    min={1}
                    max={365}
                    className="input"
                    style={{ width: 95 }}
                    value={intervalValue}
                    onChange={(e) => setIntervalValue(e.target.value)}
                  />
                  <select
                    className="select"
                    value={intervalUnit}
                    onChange={(e) => setIntervalUnit(e.target.value)}
                  >
                    <option value="minutes">Minutes</option>
                    <option value="hours">Hours</option>
                    <option value="days">Days</option>
                  </select>
                </div>
              </div>

              <div className="field">
                <label className="field-label">Start Date & Time (Optional)</label>
                <input
                  type="datetime-local"
                  className="input"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                />
              </div>

              <div className="row" style={{ justifyContent: "flex-end" }}>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setCreateOpen(false)}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={submitting}
                >
                  {submitting ? "Saving..." : "Create Schedule"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}