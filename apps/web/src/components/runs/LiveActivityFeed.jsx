import { useState } from "react";
import { formatDuration, statusBadgeMeta } from "../../utils/format.js";
import DiffViewer from "./DiffViewer.jsx";

const ROLE_LABELS = {
  queue: "QUEUE",
  analyzer: "ARCHITECT",
  coder: "CODER",
  reviewer: "REVIEWER",
  sandbox: "SANDBOX",
  fixer: "AUTO-FIXER",
  summarizer: "SUMMARIZER",
  github: "GITHUB",
  approval: "READY FOR REVIEW",
  completed: "COMPLETED",
};

export default function LiveActivityFeed({ execution, isActive }) {
  const [expandedCodePaths, setExpandedCodePaths] = useState({});
  const [selectedAttempt, setSelectedAttempt] = useState("latest");
  const [viewMode, setViewMode] = useState("code"); // "code" | "diff"

  if (!execution) return null;

  const logs = execution.logs || [];
  const changes = execution.generatedChanges || [];
  const agentRuns = execution.agentRuns || [];
  const live = execution.liveActivity || {};

  const activeChange =
    selectedAttempt === "latest"
      ? changes[0] || execution.latestChange
      : changes.find((c) => String(c.attempt) === String(selectedAttempt)) ||
        changes[0];

  const toggleFilePreview = (key) => {
    setExpandedCodePaths((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  return (
    <div className="stack">
      {/* Live AI Activity Hero Banner */}
      <div
        className="panel panel-body stack"
        style={{
          gap: "0.65rem",
          borderColor: isActive ? "rgba(59,130,246,0.45)" : "var(--border)",
          background: isActive ? "var(--accent-soft)" : "var(--bg-surface)",
        }}
      >
        <div className="row-between" style={{ flexWrap: "wrap" }}>
          <div className="row">
            {isActive && <span className="live-dot" />}
            <span className="badge badge-info">
              {ROLE_LABELS[live.activeRole] ||
                execution.currentStep ||
                "AGENT"}
            </span>
            <span style={{ fontWeight: 600, fontSize: 13.5 }}>
              {live.headline || `Step: ${execution.currentStep}`}
            </span>
          </div>
          {live.updatedAt && (
            <span style={{ fontSize: 11.5, color: "var(--text-muted)" }}>
              Updated {new Date(live.updatedAt).toLocaleTimeString()}
            </span>
          )}
        </div>

        {live.detail && (
          <p style={{ fontSize: 12.5, color: "var(--text-secondary)" }}>
            {live.detail}
          </p>
        )}

        {live.activeFiles?.length > 0 && (
          <div className="row" style={{ flexWrap: "wrap", gap: "0.35rem" }}>
            <span style={{ fontSize: 11.5, color: "var(--text-muted)" }}>
              Active files:
            </span>
            {live.activeFiles.map((file) => (
              <code
                key={file}
                className="badge mono"
                style={{ fontSize: 11, background: "var(--bg-surface)" }}
              >
                {file}
              </code>
            ))}
          </div>
        )}
      </div>

      {/* Live Code Writing Stream (renders as soon as Gemini writes any files) */}
      <div className="panel">
        <div className="panel-header" style={{ flexWrap: "wrap" }}>
          <div className="row">
            <span style={{ fontWeight: 600, fontSize: 13.5 }}>
              Live Code Written by AI
            </span>
            {activeChange && (
              <span className="badge badge-success">
                Attempt #{activeChange.attempt} · {activeChange.files?.length || 0}{" "}
                file(s) (+{activeChange.totalAdditions || 0}/-
                {activeChange.totalDeletions || 0})
              </span>
            )}
          </div>

          <div className="row" style={{ gap: "0.45rem", flexWrap: "wrap" }}>
            {changes.length > 1 && (
              <select
                className="select"
                style={{ width: 145, padding: "0.22rem 0.45rem", fontSize: 12 }}
                value={selectedAttempt}
                onChange={(e) => setSelectedAttempt(e.target.value)}
              >
                <option value="latest">Latest Attempt</option>
                {changes.map((c) => (
                  <option key={c._id || c.attempt} value={c.attempt}>
                    Attempt #{c.attempt} {c.isFinal ? "(Final)" : ""}
                  </option>
                ))}
              </select>
            )}

            <button
              type="button"
              className={`btn btn-sm ${viewMode === "code" ? "btn-primary" : "btn-secondary"}`}
              onClick={() => setViewMode("code")}
            >
              Written Code
            </button>
            <button
              type="button"
              className={`btn btn-sm ${viewMode === "diff" ? "btn-primary" : "btn-secondary"}`}
              onClick={() => setViewMode("diff")}
            >
              Unified Diff
            </button>
          </div>
        </div>

        <div className="panel-body">
          {!activeChange?.files?.length ? (
            <div style={{ color: "var(--text-muted)", fontSize: 13 }}>
              {isActive
                ? "Gemini is currently inspecting your repository before writing code..."
                : "No code files generated yet."}
            </div>
          ) : viewMode === "diff" ? (
            <DiffViewer files={activeChange.files} />
          ) : (
            <div className="stack" style={{ gap: "0.85rem" }}>
              {activeChange.summary && (
                <div style={{ fontSize: 12.5, color: "var(--text-secondary)" }}>
                  <strong>Patch Summary:</strong> {activeChange.summary}
                </div>
              )}

              {activeChange.files.map((file) => (
                <div key={file.path} className="diff-file-card" style={{ marginBottom: 0 }}>
                  <div className="diff-file-header">
                    <div className="row">
                      <span
                        className={
                          file.action === "create"
                            ? "badge badge-success"
                            : "badge badge-info"
                        }
                      >
                        {file.action}
                      </span>
                      <span className="mono" style={{ fontWeight: 600 }}>
                        {file.path}
                      </span>
                    </div>
                    <div className="row mono" style={{ fontSize: 11.5 }}>
                      <span style={{ color: "var(--success)" }}>
                        +{file.additions || 0}
                      </span>
                      <span style={{ color: "var(--danger)" }}>
                        -{file.deletions || 0}
                      </span>
                    </div>
                  </div>
                  <pre
                    className="mono"
                    style={{
                      margin: 0,
                      padding: "0.75rem 0.9rem",
                      fontSize: 12,
                      lineHeight: 1.55,
                      maxHeight: 340,
                      overflow: "auto",
                      color: "var(--text-primary)",
                    }}
                  >
                    {file.newContent}
                  </pre>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Detailed Step-by-Step AI Timeline */}
      <div className="grid-2" style={{ alignItems: "start" }}>
        <div className="panel">
          <div className="panel-header">
            <h3 style={{ fontSize: 13.5 }}>Detailed Step-by-Step Activity</h3>
            <span className="badge">{logs.length} events</span>
          </div>
          <div className="panel-body">
            {logs.length === 0 ? (
              <div style={{ color: "var(--text-muted)", fontSize: 12.5 }}>
                Waiting for agent execution events...
              </div>
            ) : (
              <div>
                {logs.map((log, idx) => {
                  const meta = log.metadata || {};
                  return (
                    <div key={idx} className="activity-feed-item">
                      <span
                        className={`activity-feed-node ${log.level || "info"}`}
                      />
                      <div className="row-between" style={{ gap: "0.5rem" }}>
                        <span
                          className="mono"
                          style={{
                            fontSize: 11,
                            fontWeight: 600,
                            color: "var(--accent)",
                          }}
                        >
                          {log.step}
                        </span>
                        <span
                          style={{ fontSize: 11, color: "var(--text-muted)" }}
                        >
                          {new Date(log.timestamp).toLocaleTimeString()}
                        </span>
                      </div>
                      <div style={{ fontSize: 12.5, marginTop: 2 }}>
                        {log.message}
                      </div>

                      {/* Metadata: Files Read */}
                      {Array.isArray(meta.filesRead) &&
                        meta.filesRead.length > 0 && (
                          <div
                            className="row"
                            style={{
                              flexWrap: "wrap",
                              gap: 4,
                              marginTop: 6,
                            }}
                          >
                            {meta.filesRead.map((f) => (
                              <code
                                key={f}
                                className="badge mono"
                                style={{ fontSize: 10.5 }}
                              >
                                read: {f}
                              </code>
                            ))}
                          </div>
                        )}

                      {/* Metadata: Planned Files */}
                      {Array.isArray(meta.plannedFiles) &&
                        meta.plannedFiles.length > 0 && (
                          <div
                            className="stack"
                            style={{ gap: 3, marginTop: 6 }}
                          >
                            {meta.plannedFiles.map((pf, i) => (
                              <div
                                key={i}
                                style={{
                                  fontSize: 11.5,
                                  color: "var(--text-secondary)",
                                }}
                              >
                                <span className="badge" style={{ marginRight: 5 }}>
                                  {pf.action || "target"}
                                </span>
                                <code className="mono">{pf.path || pf}</code>
                              </div>
                            ))}
                          </div>
                        )}

                      {/* Metadata: Files Written + Expandable Snippet */}
                      {Array.isArray(meta.filesWritten) &&
                        meta.filesWritten.length > 0 && (
                          <div
                            className="stack"
                            style={{ gap: 6, marginTop: 6 }}
                          >
                            {meta.filesWritten.map((fw) => {
                              const toggleKey = `${idx}-${fw.path}`;
                              const isOpen = Boolean(
                                expandedCodePaths[toggleKey],
                              );
                              return (
                                <div
                                  key={fw.path}
                                  className="panel"
                                  style={{
                                    padding: "0.45rem 0.65rem",
                                    background: "var(--bg-canvas)",
                                  }}
                                >
                                  <div className="row-between">
                                    <div className="row">
                                      <span className="badge badge-success">
                                        {fw.action}
                                      </span>
                                      <code
                                        className="mono"
                                        style={{ fontSize: 11.5 }}
                                      >
                                        {fw.path}
                                      </code>
                                    </div>
                                    <div className="row">
                                      <span
                                        className="mono"
                                        style={{
                                          fontSize: 11,
                                          color: "var(--success)",
                                        }}
                                      >
                                        +{fw.additions}/-{fw.deletions}
                                      </span>
                                      {fw.preview && (
                                        <button
                                          type="button"
                                          className="btn btn-ghost btn-sm"
                                          onClick={() =>
                                            toggleFilePreview(toggleKey)
                                          }
                                        >
                                          {isOpen ? "Hide" : "Preview"}
                                        </button>
                                      )}
                                    </div>
                                  </div>
                                  {isOpen && fw.preview && (
                                    <pre
                                      className="mono"
                                      style={{
                                        marginTop: 6,
                                        marginBottom: 0,
                                        fontSize: 11,
                                        maxHeight: 180,
                                        overflow: "auto",
                                        color: "var(--text-secondary)",
                                      }}
                                    >
                                      {fw.preview}
                                    </pre>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        )}

                      {/* Metadata: Sandbox Checks */}
                      {Array.isArray(meta.checks) && meta.checks.length > 0 && (
                        <div className="stack" style={{ gap: 4, marginTop: 6 }}>
                          {meta.checks.map((chk, cIdx) => (
                            <div
                              key={cIdx}
                              className="row-between"
                              style={{ fontSize: 11.5 }}
                            >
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
                                <span className="mono">{chk.name}</span>
                              </div>
                              <span style={{ color: "var(--text-muted)" }}>
                                {formatDuration(chk.durationMs)}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}

                      {/* Metadata: Review Issues */}
                      {Array.isArray(meta.issues) && meta.issues.length > 0 && (
                        <div className="stack" style={{ gap: 4, marginTop: 6 }}>
                          {meta.issues.map((iss, rIdx) => (
                            <div
                              key={rIdx}
                              style={{
                                fontSize: 11.5,
                                color: "var(--warning)",
                              }}
                            >
                              [{iss.severity?.toUpperCase()}]{" "}
                              <code className="mono">{iss.file}</code>:{" "}
                              {iss.message}
                            </div>
                          ))}
                        </div>
                      )}

                      {/* Metadata: Error feedback sent to Auto-Fix */}
                      {meta.errorFeedback && (
                        <pre
                          className="mono"
                          style={{
                            marginTop: 6,
                            marginBottom: 0,
                            padding: "0.45rem",
                            borderRadius: 4,
                            background: "var(--danger-soft)",
                            color: "var(--danger)",
                            fontSize: 11,
                            whiteSpace: "pre-wrap",
                          }}
                        >
                          {meta.errorFeedback}
                        </pre>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* AI Agent Calls & Token Telemetry */}
        <div className="panel">
          <div className="panel-header">
            <h3 style={{ fontSize: 13.5 }}>AI Agent Calls & Telemetry</h3>
            <span className="badge">{agentRuns.length} call(s)</span>
          </div>
          <div>
            {agentRuns.length === 0 ? (
              <div
                style={{
                  padding: "1.25rem",
                  color: "var(--text-muted)",
                  fontSize: 12.5,
                }}
              >
                AI invocation metrics will appear here as Gemini executes.
              </div>
            ) : (
              agentRuns.map((run) => {
                const badge = statusBadgeMeta(run.status);
                return (
                  <div
                    key={run._id || `${run.agentRole}-${run.attempt}`}
                    style={{
                      padding: "0.75rem 1rem",
                      borderBottom: "1px solid var(--border)",
                    }}
                  >
                    <div className="row-between">
                      <div className="row">
                        <span
                          className="badge"
                          style={{ textTransform: "uppercase" }}
                        >
                          {run.agentRole}
                        </span>
                        <span style={{ fontSize: 12, fontWeight: 500 }}>
                          Attempt #{run.attempt}
                        </span>
                      </div>
                      <span className={badge.className}>{badge.label}</span>
                    </div>

                    {run.summary && (
                      <div
                        style={{
                          fontSize: 12,
                          color: "var(--text-secondary)",
                          marginTop: 5,
                        }}
                      >
                        {run.summary}
                      </div>
                    )}

                    {run.errorMessage && (
                      <div
                        style={{
                          fontSize: 12,
                          color: "var(--danger)",
                          marginTop: 4,
                        }}
                      >
                        {run.errorMessage}
                      </div>
                    )}

                    <div
                      className="row mono"
                      style={{
                        fontSize: 11,
                        color: "var(--text-muted)",
                        marginTop: 5,
                        gap: "0.75rem",
                      }}
                    >
                      <span>{formatDuration(run.latencyMs)}</span>
                      {run.tokenUsage?.totalTokens > 0 && (
                        <span>
                          {run.tokenUsage.totalTokens.toLocaleString()} tokens
                        </span>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>
    </div>
  );
}