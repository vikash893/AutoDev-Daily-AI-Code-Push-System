import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import {
  BranchIcon,
  ExternalLinkIcon,
  GitHubIcon,
  RefreshIcon,
  ShieldIcon,
} from "../components/common/Icons.jsx";
import DiffViewer from "../components/runs/DiffViewer.jsx";
import LiveActivityFeed from "../components/runs/LiveActivityFeed.jsx";
import PipelineStepper from "../components/runs/PipelineStepper.jsx";
import { useToast } from "../context/AuthContext.jsx";
import { extractErrorMessage, tasksApi } from "../services/api.js";
import {
  formatDateTime,
  formatDuration,
  statusBadgeMeta,
} from "../utils/format.js";

const ACTIVE_EXEC_STATES = new Set([
  "queued",
  "analyzing",
  "generating",
  "reviewing",
  "testing",
  "fixing",
  "delivering",
]);

export default function TaskDetailsPage() {
  const { id } = useParams();
  const [searchParams] = useSearchParams();
  const { notify } = useToast();

  const [details, setDetails] = useState(null);
  const [selectedRepoLinkId, setSelectedRepoLinkId] = useState("");
  const [selectedExecId, setSelectedExecId] = useState(
    searchParams.get("executionId") || "",
  );
  const [activeTab, setActiveTab] = useState("live");
  const [hasUserPickedTab, setHasUserPickedTab] = useState(false);
  const [elapsedTick, setElapsedTick] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  // Delivery controls
  const [deliveryMode, setDeliveryMode] = useState("draft_pr");
  const [targetBranch, setTargetBranch] = useState("");
  const [commitMessage, setCommitMessage] = useState("");
  const [prTitle, setPrTitle] = useState("");
  const [allowMainPush, setAllowMainPush] = useState(false);
  const [delivering, setDelivering] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [logSearch, setLogSearch] = useState("");
  const [autoScrollLogs, setAutoScrollLogs] = useState(true);
  const logTerminalRef = useRef(null);

  const fetchDetails = useCallback(async () => {
    try {
      const res = await tasksApi.get(id);
      setDetails(res);
      setError("");

      if (!selectedRepoLinkId && res.taskRepositories?.[0]) {
        setSelectedRepoLinkId(res.taskRepositories[0].id);
      }
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [id, selectedRepoLinkId]);

  useEffect(() => {
    fetchDetails();
  }, [fetchDetails]);

  // Auto-poll every 1.2s while any execution is actively running
  useEffect(() => {
    const anyActive = details?.executions?.some((e) =>
      ACTIVE_EXEC_STATES.has(e.status),
    );
    if (!anyActive) return undefined;
    const pollTimer = setInterval(fetchDetails, 1200);
    const clockTimer = setInterval(() => setElapsedTick((t) => t + 1), 1000);
    return () => {
      clearInterval(pollTimer);
      clearInterval(clockTimer);
    };
  }, [details, fetchDetails]);

  const repoExecutions = (details?.executions || []).filter((ex) =>
    selectedRepoLinkId
      ? String(ex.taskRepositoryId) === selectedRepoLinkId
      : true,
  );

  const currentExec =
    repoExecutions.find((e) => e.id === selectedExecId) ||
    repoExecutions[0] ||
    details?.executions?.[0] ||
    null;

  // Automatically focus Live Activity while running and Final Diff once ready for approval (unless user clicked a tab manually)
  useEffect(() => {
    if (!currentExec || hasUserPickedTab) return;
    if (ACTIVE_EXEC_STATES.has(currentExec.status)) {
      setActiveTab("live");
    } else if (
      ["awaiting_approval", "succeeded"].includes(currentExec.status) &&
      currentExec.latestChange?.files?.length
    ) {
      setActiveTab("diff");
    }
  }, [currentExec?.id, currentExec?.status, hasUserPickedTab]);

  // Auto-scroll raw terminal logs when enabled
  useEffect(() => {
    if (activeTab === "logs" && autoScrollLogs && logTerminalRef.current) {
      logTerminalRef.current.scrollTop = logTerminalRef.current.scrollHeight;
    }
  }, [activeTab, autoScrollLogs, currentExec?.logs?.length]);

  // Real-time SSE log/status streaming while current execution is active
  useEffect(() => {
    if (!currentExec?.id || !ACTIVE_EXEC_STATES.has(currentExec.status)) {
      return undefined;
    }
    const stream = new EventSource(tasksApi.getStreamUrl(currentExec.id));
    stream.addEventListener("status", () => {
      fetchDetails();
    });
    stream.addEventListener("logs", () => {
      fetchDetails();
    });
    stream.addEventListener("done", () => {
      fetchDetails();
      stream.close();
    });
    stream.onerror = () => {
      stream.close();
    };
    return () => stream.close();
  }, [currentExec?.id, currentExec?.status, fetchDetails]);

  // Populate delivery defaults whenever execution transitions to awaiting_approval
  useEffect(() => {
    if (!currentExec) return;
    setTargetBranch((prev) => prev || currentExec.proposedBranch || "");
    setCommitMessage(
      (prev) => prev || currentExec.finalSummary?.commitMessage || "",
    );
    setPrTitle((prev) => prev || currentExec.finalSummary?.prTitle || "");
  }, [currentExec?.id, currentExec?.status]);

  if (loading) {
    return <div className="empty-state">Loading task execution details...</div>;
  }

  if (error || !details?.task) {
    return (
      <div className="panel panel-body stack">
        <div style={{ color: "var(--danger)" }}>{error || "Task not found"}</div>
        <Link to="/tasks" className="btn btn-secondary" style={{ width: "fit-content" }}>
          ← Back to Tasks
        </Link>
      </div>
    );
  }

  const { task, taskRepositories } = details;
  const taskBadge = statusBadgeMeta(task.status);
  const execBadge = currentExec ? statusBadgeMeta(currentExec.status) : taskBadge;
  const latestChange = currentExec?.latestChange;
  const latestReview = currentExec?.latestReview;
  const latestTest = currentExec?.latestTest;
  const isCurrentActive = Boolean(
    currentExec && ACTIVE_EXEC_STATES.has(currentExec.status),
  );
  const liveElapsedMs =
    isCurrentActive && currentExec?.startedAt
      ? Math.max(0, Date.now() - new Date(currentExec.startedAt).getTime()) +
        elapsedTick * 0
      : currentExec?.durationMs;

  const isProtectedBranchTarget = ["main", "master", "production"].includes(
    targetBranch.trim().toLowerCase(),
  );

  const handleApproveAndDeliver = async (e) => {
    e.preventDefault();
    if (!currentExec) return;
    if (!targetBranch.trim()) {
      notify("Specify a target branch name", "error");
      return;
    }
    setDelivering(true);
    try {
      const res = await tasksApi.approveExecution(currentExec.id, {
        mode: deliveryMode,
        targetBranch: targetBranch.trim(),
        baseBranch: currentExec.baseBranch,
        commitMessage: commitMessage.trim() || undefined,
        prTitle: prTitle.trim() || undefined,
        allowMainPush,
      });
      notify(
        res.delivery?.pullRequest
          ? `Opened Pull Request #${res.delivery.pullRequest.number} on GitHub!`
          : `Pushed approved changes to branch ${res.delivery.targetBranch}!`,
        "success",
      );
      await fetchDetails();
    } catch (err) {
      notify(extractErrorMessage(err), "error");
    } finally {
      setDelivering(false);
    }
  };

  const handleRetryExecution = async () => {
    setRetrying(true);
    try {
      if (currentExec) {
        const res = await tasksApi.retryExecution(currentExec.id);
        setSelectedExecId(res.execution.id);
      } else {
        await tasksApi.retry(task.id);
      }
      notify("Queued fresh autonomous execution attempt", "success");
      await fetchDetails();
    } catch (err) {
      notify(extractErrorMessage(err), "error");
    } finally {
      setRetrying(false);
    }
  };

  const handleCancelTask = async () => {
    try {
      await tasksApi.cancel(task.id);
      notify("Cancelled active execution", "info");
      await fetchDetails();
    } catch (err) {
      notify(extractErrorMessage(err), "error");
    }
  };

  return (
    <div className="stack">
      {/* Header */}
      <div className="page-header" style={{ marginBottom: "0.25rem" }}>
        <div style={{ maxWidth: 780 }}>
          <div className="row" style={{ marginBottom: 6 }}>
            <Link
              to="/tasks"
              style={{ fontSize: 12.5, color: "var(--text-muted)" }}
            >
              ← Tasks
            </Link>
            <span className={execBadge.className}>{execBadge.label}</span>
            {currentExec?.attemptCount > 1 && (
              <span className="badge">
                Attempt #{currentExec.attemptCount}
              </span>
            )}
          </div>
          <h1 className="page-title">{task.title}</h1>
          <p
            style={{
              color: "var(--text-secondary)",
              fontSize: 13.5,
              marginTop: 6,
              whiteSpace: "pre-wrap",
            }}
          >
            {task.prompt}
          </p>
        </div>

        <div className="row">
          {currentExec && ACTIVE_EXEC_STATES.has(currentExec.status) ? (
            <button
              type="button"
              className="btn btn-danger"
              onClick={handleCancelTask}
            >
              Cancel Run
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-secondary"
              onClick={handleRetryExecution}
              disabled={retrying}
            >
              <RefreshIcon size={14} />
              <span>{retrying ? "Re-queueing..." : "Re-run Agent"}</span>
            </button>
          )}
        </div>
      </div>

      {/* Multi-Repository Context Switcher */}
      {taskRepositories.length > 0 && (
        <div className="row-between" style={{ flexWrap: "wrap" }}>
          <div className="row" style={{ flexWrap: "wrap", gap: "0.45rem" }}>
            {taskRepositories.map((tr) => {
              const active = tr.id === selectedRepoLinkId;
              const trBadge = statusBadgeMeta(tr.status);
              return (
                <button
                  key={tr.id}
                  type="button"
                  onClick={() => {
                    setSelectedRepoLinkId(tr.id);
                    setSelectedExecId("");
                    setTargetBranch("");
                  }}
                  className={`btn btn-sm ${active ? "btn-primary" : "btn-secondary"}`}
                >
                  <BranchIcon size={13} />
                  <span>{tr.repoFullName}</span>
                  <span
                    className={trBadge.className}
                    style={{ marginLeft: 4, padding: "0 6px" }}
                  >
                    {trBadge.label}
                  </span>
                </button>
              );
            })}
          </div>

          {repoExecutions.length > 1 && (
            <div className="row">
              <span style={{ fontSize: 12, color: "var(--text-muted)" }}>
                Execution Run:
              </span>
              <select
                className="select"
                style={{ width: 230, padding: "0.28rem 0.5rem", fontSize: 12 }}
                value={currentExec?.id || ""}
                onChange={(e) => setSelectedExecId(e.target.value)}
              >
                {repoExecutions.map((ex, i) => (
                  <option key={ex.id} value={ex.id}>
                    Run #{repoExecutions.length - i} ({ex.trigger}) —{" "}
                    {formatDateTime(ex.createdAt)}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>
      )}

      {/* 8-Step Autonomous Pipeline Progress */}
      {currentExec && (
        <div className="panel panel-body stack" style={{ gap: "0.75rem" }}>
          <div className="row-between" style={{ flexWrap: "wrap" }}>
            <span style={{ fontSize: 12.5, fontWeight: 600 }}>
              Autonomous Pipeline Progress
            </span>
            <span style={{ fontSize: 12, color: "var(--text-muted)" }}>
              Base: <code className="mono">{currentExec.baseBranch}</code> →
              Working:{" "}
              <code className="mono">{currentExec.proposedBranch}</code>
              {liveElapsedMs ? ` · ${formatDuration(liveElapsedMs)}` : ""}
              {currentExec.tokenUsage?.totalTokens > 0
                ? ` · ${currentExec.tokenUsage.totalTokens.toLocaleString()} tokens (₹${((currentExec.costPaise || 0) / 100).toFixed(2)})`
                : ""}
            </span>
          </div>
          <PipelineStepper
            currentStep={currentExec.currentStep}
            status={currentExec.status}
          />
          {currentExec.error?.message && (
            <div
              style={{
                padding: "0.7rem 0.9rem",
                borderRadius: 6,
                background: "var(--danger-soft)",
                border: "1px solid rgba(239,68,68,0.3)",
                color: "var(--danger)",
                fontSize: 12.5,
              }}
            >
              <strong>{currentExec.error.code || "Error"}:</strong>{" "}
              {currentExec.error.message}
            </div>
          )}
        </div>
      )}

      {/* Delivered Confirmation Banner */}
      {currentExec?.delivery?.approved && (
        <div
          className="panel panel-body row-between"
          style={{
            borderColor: "rgba(16,185,129,0.4)",
            background: "var(--success-soft)",
            flexWrap: "wrap",
          }}
        >
          <div>
            <div style={{ fontWeight: 600, color: "var(--success)" }}>
              Delivered to GitHub ({currentExec.delivery.targetBranch})
            </div>
            <div style={{ fontSize: 12.5, color: "var(--text-secondary)" }}>
              Commit{" "}
              <code className="mono">
                {currentExec.delivery.commitSha?.slice(0, 7)}
              </code>{" "}
              published at {formatDateTime(currentExec.delivery.deliveredAt)}.
            </div>
          </div>

          <div className="row">
            {currentExec.delivery.commitUrl && (
              <a
                href={currentExec.delivery.commitUrl}
                target="_blank"
                rel="noreferrer"
                className="btn btn-secondary btn-sm"
              >
                <span>View Commit</span>
                <ExternalLinkIcon size={12} />
              </a>
            )}
            {currentExec.delivery.pullRequestUrl && (
              <a
                href={currentExec.delivery.pullRequestUrl}
                target="_blank"
                rel="noreferrer"
                className="btn btn-primary btn-sm"
              >
                <GitHubIcon size={13} />
                <span>
                  Open PR #{currentExec.delivery.pullRequestNumber}
                </span>
                <ExternalLinkIcon size={12} />
              </a>
            )}
          </div>
        </div>
      )}

      {/* Human-in-the-Loop Approval & GitHub Delivery Panel */}
      {currentExec &&
        ["awaiting_approval", "needs_human"].includes(currentExec.status) &&
        latestChange?.files?.length > 0 && (
          <div
            className="panel"
            style={{ borderColor: "rgba(59,130,246,0.4)" }}
          >
            <div
              className="panel-header"
              style={{ background: "var(--accent-soft)" }}
            >
              <div className="row">
                <ShieldIcon size={16} />
                <span style={{ fontWeight: 600, fontSize: 13.5 }}>
                  Approve & Deliver Verified Changes to GitHub
                </span>
              </div>
              <span style={{ fontSize: 12, color: "var(--text-secondary)" }}>
                {latestChange.files.length} modified file(s) · +
                {latestChange.totalAdditions}/-{latestChange.totalDeletions}
              </span>
            </div>

            <form
              onSubmit={handleApproveAndDeliver}
              className="panel-body stack"
            >
              {currentExec.finalSummary?.explanation && (
                <p style={{ fontSize: 13, color: "var(--text-secondary)" }}>
                  {currentExec.finalSummary.explanation}
                </p>
              )}

              <div className="grid-2">
                <div className="field">
                  <label className="field-label">GitHub Delivery Method</label>
                  <select
                    className="select"
                    value={deliveryMode}
                    onChange={(e) => setDeliveryMode(e.target.value)}
                  >
                    <option value="draft_pr">
                      Create Draft Pull Request (Recommended)
                    </option>
                    <option value="pr">Create Ready Pull Request</option>
                    <option value="branch_push">
                      Push Commit to Selected Branch Only
                    </option>
                  </select>
                </div>

                <div className="field">
                  <label className="field-label">
                    Target Branch (Base: {currentExec.baseBranch})
                  </label>
                  <input
                    type="text"
                    className="input mono"
                    value={targetBranch}
                    onChange={(e) => setTargetBranch(e.target.value)}
                    required
                  />
                </div>
              </div>

              <div className="grid-2">
                <div className="field">
                  <label className="field-label">Commit Message</label>
                  <input
                    type="text"
                    className="input"
                    value={commitMessage}
                    onChange={(e) => setCommitMessage(e.target.value)}
                  />
                </div>

                {deliveryMode !== "branch_push" && (
                  <div className="field">
                    <label className="field-label">Pull Request Title</label>
                    <input
                      type="text"
                      className="input"
                      value={prTitle}
                      onChange={(e) => setPrTitle(e.target.value)}
                    />
                  </div>
                )}
              </div>

              {deliveryMode === "branch_push" && isProtectedBranchTarget && (
                <label
                  className="row"
                  style={{
                    padding: "0.65rem 0.85rem",
                    borderRadius: 6,
                    background: "var(--warning-soft)",
                    color: "var(--warning)",
                    fontSize: 12.5,
                    cursor: "pointer",
                  }}
                >
                  <input
                    type="checkbox"
                    checked={allowMainPush}
                    onChange={(e) => setAllowMainPush(e.target.checked)}
                  />
                  <span>
                    I explicitly authorize pushing directly to protected branch{" "}
                    <code className="mono">{targetBranch}</code>.
                  </span>
                </label>
              )}

              <div className="row" style={{ justifyContent: "flex-end" }}>
                <button
                  type="submit"
                  className="btn btn-accent btn-lg"
                  disabled={
                    delivering ||
                    (deliveryMode === "branch_push" &&
                      isProtectedBranchTarget &&
                      !allowMainPush)
                  }
                >
                  <GitHubIcon size={15} />
                  <span>
                    {delivering
                      ? "Publishing to GitHub..."
                      : deliveryMode === "draft_pr"
                        ? "Approve & Create Draft PR"
                        : deliveryMode === "pr"
                          ? "Approve & Create Pull Request"
                          : "Approve & Push Branch"}
                  </span>
                </button>
              </div>
            </form>
          </div>
        )}

      {/* Inspection Tabs */}
      <div>
        <div className="tabs-bar">
          <button
            type="button"
            className={`tab-btn ${activeTab === "live" ? "active" : ""}`}
            onClick={() => {
              setHasUserPickedTab(true);
              setActiveTab("live");
            }}
          >
            <span className="row" style={{ gap: 6 }}>
              {isCurrentActive && <span className="live-dot" />}
              <span>Live AI Activity ({currentExec?.logs?.length || 0})</span>
            </span>
          </button>
          <button
            type="button"
            className={`tab-btn ${activeTab === "diff" ? "active" : ""}`}
            onClick={() => {
              setHasUserPickedTab(true);
              setActiveTab("diff");
            }}
          >
            Final Diff ({latestChange?.files?.length || 0})
          </button>
          <button
            type="button"
            className={`tab-btn ${activeTab === "plan" ? "active" : ""}`}
            onClick={() => {
              setHasUserPickedTab(true);
              setActiveTab("plan");
            }}
          >
            AI Implementation Plan
          </button>
          <button
            type="button"
            className={`tab-btn ${activeTab === "review" ? "active" : ""}`}
            onClick={() => {
              setHasUserPickedTab(true);
              setActiveTab("review");
            }}
          >
            Code Review{" "}
            {latestReview ? `(${latestReview.score}/100)` : ""}
          </button>
          <button
            type="button"
            className={`tab-btn ${activeTab === "tests" ? "active" : ""}`}
            onClick={() => {
              setHasUserPickedTab(true);
              setActiveTab("tests");
            }}
          >
            Sandbox Tests{" "}
            {latestTest ? (latestTest.passed ? "✓" : "✕") : ""}
          </button>
          <button
            type="button"
            className={`tab-btn ${activeTab === "logs" ? "active" : ""}`}
            onClick={() => {
              setHasUserPickedTab(true);
              setActiveTab("logs");
            }}
          >
            Raw Terminal Logs
          </button>
        </div>

        {activeTab === "live" && (
          <LiveActivityFeed
            execution={currentExec}
            isActive={isCurrentActive}
          />
        )}

        {activeTab === "diff" && (
          <DiffViewer files={latestChange?.files || []} />
        )}

        {activeTab === "plan" && (
          <div className="panel panel-body stack">
            {!currentExec?.implementationPlan ? (
              <div className="empty-state">
                Implementation plan is being generated...
              </div>
            ) : (
              <>
                <div>
                  <h3 style={{ fontSize: 14, marginBottom: 4 }}>
                    Architectural Summary
                  </h3>
                  <p style={{ color: "var(--text-secondary)", fontSize: 13 }}>
                    {currentExec.implementationPlan.summary}
                  </p>
                </div>

                {currentExec.implementationPlan.detectedStack && (
                  <div className="row" style={{ flexWrap: "wrap" }}>
                    <span className="badge">
                      Language:{" "}
                      {currentExec.implementationPlan.detectedStack.language}
                    </span>
                    <span className="badge">
                      Framework:{" "}
                      {currentExec.implementationPlan.detectedStack.framework}
                    </span>
                    <span className="badge">
                      Package Manager:{" "}
                      {
                        currentExec.implementationPlan.detectedStack
                          .packageManager
                      }
                    </span>
                  </div>
                )}

                <div>
                  <h4 style={{ fontSize: 13, marginBottom: 8 }}>Subtasks</h4>
                  <div className="stack" style={{ gap: "0.5rem" }}>
                    {(currentExec.implementationPlan.subtasks || []).map(
                      (st) => (
                        <div
                          key={st.id}
                          className="panel"
                          style={{
                            padding: "0.7rem 0.9rem",
                            background: "var(--bg-canvas)",
                          }}
                        >
                          <div style={{ fontWeight: 500, fontSize: 13 }}>
                            {st.title}
                          </div>
                          <div
                            style={{
                              fontSize: 12.5,
                              color: "var(--text-secondary)",
                              marginTop: 2,
                            }}
                          >
                            {st.description}
                          </div>
                        </div>
                      ),
                    )}
                  </div>
                </div>

                <div>
                  <h4 style={{ fontSize: 13, marginBottom: 8 }}>
                    Affected Files
                  </h4>
                  <div className="stack" style={{ gap: 4 }}>
                    {(currentExec.implementationPlan.affectedFiles || []).map(
                      (af, idx) => (
                        <div
                          key={idx}
                          className="row"
                          style={{ fontSize: 12.5 }}
                        >
                          <span className="badge">{af.action}</span>
                          <code className="mono">{af.path}</code>
                          <span style={{ color: "var(--text-muted)" }}>
                            — {af.reason}
                          </span>
                        </div>
                      ),
                    )}
                  </div>
                </div>
              </>
            )}
          </div>
        )}

        {activeTab === "review" && (
          <div className="panel panel-body stack">
            {!latestReview ? (
              <div className="empty-state">
                Independent AI code review has not run yet.
              </div>
            ) : (
              <>
                <div className="row-between" style={{ flexWrap: "wrap" }}>
                  <div>
                    <h3 style={{ fontSize: 15 }}>
                      Independent Review Verdict:{" "}
                      {latestReview.verdict.replace(/_/g, " ").toUpperCase()}
                    </h3>
                    <p
                      style={{
                        color: "var(--text-secondary)",
                        fontSize: 13,
                        marginTop: 4,
                      }}
                    >
                      {latestReview.summary}
                    </p>
                  </div>
                  <span
                    className={
                      latestReview.verdict === "approved"
                        ? "badge badge-success"
                        : "badge badge-danger"
                    }
                    style={{ fontSize: 13, padding: "0.3rem 0.75rem" }}
                  >
                    Score {latestReview.score}/100
                  </span>
                </div>

                {latestReview.categories && (
                  <div className="metrics-grid" style={{ marginBottom: 0 }}>
                    {Object.entries(latestReview.categories).map(([k, val]) => (
                      <div key={k} className="metric-card" style={{ padding: "0.7rem" }}>
                        <span className="metric-label" style={{ textTransform: "capitalize" }}>
                          {k.replace(/([A-Z])/g, " $1")}
                        </span>
                        <span style={{ fontSize: 18, fontWeight: 600 }}>
                          {val}/100
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                <div>
                  <h4 style={{ fontSize: 13, marginBottom: 8 }}>
                    Review Findings ({latestReview.issues?.length || 0})
                  </h4>
                  {!latestReview.issues?.length ? (
                    <div style={{ color: "var(--success)", fontSize: 13 }}>
                      No code quality, logic, or security issues reported.
                    </div>
                  ) : (
                    <div className="stack" style={{ gap: "0.55rem" }}>
                      {latestReview.issues.map((iss, idx) => (
                        <div
                          key={idx}
                          className="panel"
                          style={{
                            padding: "0.75rem",
                            background: "var(--bg-canvas)",
                          }}
                        >
                          <div className="row" style={{ marginBottom: 4 }}>
                            <span
                              className={
                                ["critical", "high"].includes(iss.severity)
                                  ? "badge badge-danger"
                                  : "badge badge-warning"
                              }
                            >
                              {iss.severity}
                            </span>
                            <code className="mono" style={{ fontSize: 12 }}>
                              {iss.file}
                              {iss.line ? `:${iss.line}` : ""}
                            </code>
                          </div>
                          <div style={{ fontSize: 13 }}>{iss.message}</div>
                          {iss.suggestion && (
                            <div
                              style={{
                                fontSize: 12,
                                color: "var(--text-secondary)",
                                marginTop: 4,
                              }}
                            >
                              Suggestion: {iss.suggestion}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        )}

        {activeTab === "tests" && (
          <div className="panel panel-body stack">
            {!latestTest ? (
              <div className="empty-state">
                Isolated sandbox verification has not run yet.
              </div>
            ) : (
              <>
                <div className="row-between">
                  <div>
                    <h3 style={{ fontSize: 15 }}>{latestTest.summary}</h3>
                    <span
                      style={{ fontSize: 12, color: "var(--text-muted)" }}
                    >
                      Environment: {latestTest.sandboxMode} · Duration:{" "}
                      {formatDuration(latestTest.totalDurationMs)}
                    </span>
                  </div>
                  <span
                    className={
                      latestTest.passed
                        ? "badge badge-success"
                        : "badge badge-danger"
                    }
                  >
                    {latestTest.passed ? "ALL CHECKS PASSED" : "CHECKS FAILED"}
                  </span>
                </div>

                <div className="stack" style={{ gap: "0.55rem" }}>
                  {(latestTest.checks || []).map((chk, idx) => (
                    <div
                      key={idx}
                      className="panel"
                      style={{
                        padding: "0.75rem 0.9rem",
                        background: "var(--bg-canvas)",
                      }}
                    >
                      <div className="row-between">
                        <div className="row">
                          <span
                            className={
                              chk.passed
                                ? "badge badge-success"
                                : "badge badge-danger"
                            }
                          >
                            {chk.passed ? "PASS" : "FAIL"}
                          </span>
                          <span style={{ fontWeight: 600, fontSize: 13 }}>
                            {chk.name}
                          </span>
                        </div>
                        <span
                          className="mono"
                          style={{ fontSize: 11.5, color: "var(--text-muted)" }}
                        >
                          exit {chk.exitCode} · {formatDuration(chk.durationMs)}
                        </span>
                      </div>
                      {(chk.stdout || chk.stderr) && (
                        <pre
                          className="mono"
                          style={{
                            marginTop: 8,
                            marginBottom: 0,
                            fontSize: 12,
                            color: chk.stderr
                              ? "var(--danger)"
                              : "var(--text-secondary)",
                            whiteSpace: "pre-wrap",
                          }}
                        >
                          {chk.stderr || chk.stdout}
                        </pre>
                      )}
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
        )}

        {activeTab === "logs" && (
          <div className="stack" style={{ gap: "0.65rem" }}>
            <div className="row-between" style={{ flexWrap: "wrap" }}>
              <input
                type="text"
                className="input"
                style={{ maxWidth: 320 }}
                placeholder="Search logs by step or message..."
                value={logSearch}
                onChange={(e) => setLogSearch(e.target.value)}
              />
              <div className="row">
                <label className="row" style={{ fontSize: 12, cursor: "pointer" }}>
                  <input
                    type="checkbox"
                    checked={autoScrollLogs}
                    onChange={(e) => setAutoScrollLogs(e.target.checked)}
                  />
                  <span>Auto-scroll</span>
                </label>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={!currentExec?.logs?.length}
                  onClick={() => {
                    const text = (currentExec?.logs || [])
                      .map(
                        (l) =>
                          `${new Date(l.timestamp).toISOString()} [${l.step}] (${l.level}) ${l.message}`,
                      )
                      .join("\n");
                    const blob = new Blob([text], { type: "text/plain" });
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement("a");
                    a.href = url;
                    a.download = `autodev-run-${currentExec.id}.log`;
                    a.click();
                    URL.revokeObjectURL(url);
                  }}
                >
                  Download Logs
                </button>
              </div>
            </div>

            <div ref={logTerminalRef} className="log-terminal mono">
              {!currentExec?.logs?.length ? (
                <div style={{ color: "var(--text-muted)" }}>
                  Waiting for execution logs...
                </div>
              ) : (
                currentExec.logs
                  .filter((l) => {
                    const q = logSearch.trim().toLowerCase();
                    if (!q) return true;
                    return (
                      String(l.step).toLowerCase().includes(q) ||
                      String(l.message).toLowerCase().includes(q)
                    );
                  })
                  .map((log, index) => (
                    <div key={index} className="log-row">
                      <span style={{ color: "var(--text-muted)", flexShrink: 0 }}>
                        {new Date(log.timestamp).toLocaleTimeString()}
                      </span>
                      <span
                        style={{
                          color:
                            log.level === "error"
                              ? "var(--danger)"
                              : log.level === "warn"
                                ? "var(--warning)"
                                : log.level === "success"
                                  ? "var(--success)"
                                  : "var(--accent)",
                          width: 135,
                          flexShrink: 0,
                        }}
                      >
                        [{log.step}]
                      </span>
                      <span style={{ color: "var(--text-primary)" }}>
                        {log.message}
                      </span>
                    </div>
                  ))
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}