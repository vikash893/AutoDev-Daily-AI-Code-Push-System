import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  ExternalLink,
  FileDiff,
  ListChecks,
  RefreshCw,
  Search,
  Square,
  Terminal,
  X,
} from "lucide-react";
import toast from "react-hot-toast";
import { getApiErrorMessage, runsApi } from "../../services/api.js";

const TERMINAL_STATES = new Set(["succeeded", "failed", "needs_human", "cancelled"]);

export function statusClass(status) {
  const s = String(status || "").toLowerCase();
  if (s === "succeeded" || s === "done" || s === "passed") return "success";
  if (s === "failed" || s === "needs_human" || s === "cancelled") return "failed";
  return "running";
}

export function formatDuration(ms) {
  if (!ms || ms <= 0) return "—";
  const sec = Math.floor(ms / 1000);
  if (sec < 60) return `${sec}s`;
  const min = Math.floor(sec / 60);
  return `${min}m ${sec % 60}s`;
}

export default function RunLogDrawer({ runId, onClose, onRunUpdated }) {
  const [run, setRun] = useState(null);
  const [logs, setLogs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [streaming, setStreaming] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [activeTab, setActiveTab] = useState("logs");
  const [logFilter, setLogFilter] = useState("");
  const [autoScroll, setAutoScroll] = useState(true);
  const logEndRef = useRef(null);

  useEffect(() => {
    if (autoScroll && activeTab === "logs") {
      logEndRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [logs, autoScroll, activeTab]);

  useEffect(() => {
    if (!runId) return undefined;
    let active = true;
    const controller = new AbortController();
    setActiveTab("logs");

    async function loadAndStream() {
      setLoading(true);
      try {
        const data = await runsApi.get(runId);
        if (!active) return;
        setRun(data.run);
        setLogs(data.logs || []);
        setLoading(false);

        if (!TERMINAL_STATES.has(data.run?.status)) {
          setStreaming(true);
          await runsApi.streamLogs(runId, {
            signal: controller.signal,
            onLog: (logEntry) => {
              if (!active) return;
              setLogs((prev) => {
                if (prev.some((item) => item.id && item.id === logEntry.id)) return prev;
                return [...prev, logEntry];
              });
            },
            onStatus: async ({ status }) => {
              if (!active) return;
              setStreaming(false);
              try {
                const latest = await runsApi.get(runId);
                if (active) {
                  setRun(latest.run);
                  onRunUpdated?.(latest.run);
                }
              } catch {
                setRun((prev) => (prev ? { ...prev, status } : prev));
              }
            },
            onError: () => {
              if (active) setStreaming(false);
            },
          });
          if (active) setStreaming(false);
        }
      } catch (err) {
        if (active) {
          setLoading(false);
          toast.error(getApiErrorMessage(err, "Failed to load run logs"));
        }
      }
    }

    loadAndStream();

    return () => {
      active = false;
      controller.abort();
    };
  }, [runId, onRunUpdated]);

  if (!runId) return null;

  async function handleCancel() {
    setCancelling(true);
    try {
      const data = await runsApi.cancel(runId);
      setRun(data.run);
      onRunUpdated?.(data.run);
      toast.success("Run cancelled");
    } catch (err) {
      toast.error(getApiErrorMessage(err, "Failed to cancel run"));
    } finally {
      setCancelling(false);
    }
  }

  async function handleRefresh() {
    try {
      const data = await runsApi.get(runId);
      setRun(data.run);
      setLogs(data.logs || []);
      onRunUpdated?.(data.run);
    } catch (err) {
      toast.error(getApiErrorMessage(err, "Failed to refresh run"));
    }
  }

  function handleDownloadLogs() {
    const content = logs
      .map(
        (l) =>
          `${l.timestamp ? new Date(l.timestamp).toISOString() : ""} [${l.level || "info"}] [${l.step || "worker"}] ${l.message}`,
      )
      .join("\n");
    const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `autodev-run-${String(runId).slice(-6)}.log`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const filteredLogs = logFilter.trim()
    ? logs.filter((l) =>
        `${l.step || ""} ${l.message || ""}`.toLowerCase().includes(logFilter.trim().toLowerCase()),
      )
    : logs;

  const diffLines = run?.diff ? run.diff.split("\n") : [];

  return (
    <div className="drawer-backdrop" onClick={onClose}>
      <aside className="drawer drawer-wide" onClick={(e) => e.stopPropagation()}>
        <div className="drawer-header">
          <div>
            <div className="drawer-title-row">
              <Terminal size={18} />
              <h3>Run #{String(runId).slice(-6)}</h3>
              {run && (
                <span className={`status ${statusClass(run.status)}`}>
                  <i /> {run.status}
                </span>
              )}
              {streaming && <span className="pill-live">LIVE</span>}
            </div>
            <p className="muted-text">
              Task: <code>{run?.taskId || "—"}</code> · Duration: {formatDuration(run?.duration)} · Cost:{" "}
              {run?.costPaise ?? 0} paise · Retries: {run?.retriesUsed ?? 0}
            </p>
          </div>

          <div className="drawer-actions">
            <button className="icon-button" onClick={handleRefresh} title="Refresh">
              <RefreshCw size={16} />
            </button>
            <button className="icon-button" onClick={handleDownloadLogs} title="Download .log">
              <Download size={16} />
            </button>
            {run && !TERMINAL_STATES.has(run.status) && (
              <button className="danger-button" onClick={handleCancel} disabled={cancelling}>
                <Square size={14} /> {cancelling ? "Cancelling..." : "Cancel"}
              </button>
            )}
            <button className="icon-button" onClick={onClose} aria-label="Close drawer">
              <X size={18} />
            </button>
          </div>
        </div>

        {run?.prUrl && (
          <div className="drawer-banner success-banner">
            <span>Pull Request opened:</span>
            <a href={run.prUrl} target="_blank" rel="noreferrer">
              {run.prUrl} <ExternalLink size={13} />
            </a>
          </div>
        )}

        {run?.errorMessage && (
          <div className="drawer-banner error-banner">
            <strong>Error:</strong> {run.errorMessage}
          </div>
        )}

        <div className="drawer-tabs">
          <button
            className={`pill-btn ${activeTab === "logs" ? "active" : ""}`}
            onClick={() => setActiveTab("logs")}
          >
            <Terminal size={13} /> Timeline &amp; Logs ({logs.length})
          </button>
          <button
            className={`pill-btn ${activeTab === "diff" ? "active" : ""}`}
            onClick={() => setActiveTab("diff")}
          >
            <FileDiff size={13} /> Diff Viewer
          </button>
          <button
            className={`pill-btn ${activeTab === "checks" ? "active" : ""}`}
            onClick={() => setActiveTab("checks")}
          >
            <ListChecks size={13} /> Checks &amp; Context
          </button>
        </div>

        {activeTab === "logs" && (
          <>
            {Array.isArray(run?.steps) && run.steps.length > 0 && (
              <div className="step-timeline">
                {run.steps.map((s, idx) => (
                  <span key={`${s.name}-${idx}`} className={`step-pill ${statusClass(s.status)}`}>
                    <CheckCircle2 size={11} />
                    <strong>{s.name}</strong>
                    {s.durationMs != null && <small>{formatDuration(s.durationMs)}</small>}
                  </span>
                ))}
              </div>
            )}

            <div className="log-toolbar">
              <div className="log-search">
                <Search size={13} />
                <input
                  placeholder="Filter logs by step or text..."
                  value={logFilter}
                  onChange={(e) => setLogFilter(e.target.value)}
                />
              </div>
              <label className="checkbox-row">
                <input
                  type="checkbox"
                  checked={autoScroll}
                  onChange={(e) => setAutoScroll(e.target.checked)}
                />
                <span>Auto-scroll</span>
              </label>
            </div>

            <div className="log-terminal">
              {loading ? (
                <div className="log-empty">Loading execution logs...</div>
              ) : filteredLogs.length === 0 ? (
                <div className="log-empty">Waiting for worker logs...</div>
              ) : (
                filteredLogs.map((entry, idx) => (
                  <div key={entry.id || idx} className={`log-line level-${entry.level || "info"}`}>
                    <span className="log-time">
                      {entry.timestamp ? new Date(entry.timestamp).toLocaleTimeString() : "--:--:--"}
                    </span>
                    <span className="log-step">[{entry.step || "worker"}]</span>
                    <span className="log-msg">{entry.message}</span>
                  </div>
                ))
              )}
              <div ref={logEndRef} />
            </div>
          </>
        )}

        {activeTab === "diff" && (
          <div className="drawer-scroll">
            <div className="diff-stats-bar">
              <span>Files Changed: {run?.diffStats?.filesChanged ?? 0}</span>
              <span className="diff-add-count">+{run?.diffStats?.additions ?? 0} additions</span>
              <span className="diff-del-count">-{run?.diffStats?.deletions ?? 0} deletions</span>
              {run?.branchName && (
                <span>
                  Branch: <code>{run.branchName}</code>
                </span>
              )}
            </div>
            {diffLines.length === 0 ? (
              <div className="log-terminal">
                <div className="log-empty">No git diff captured for this run yet.</div>
              </div>
            ) : (
              <div className="log-terminal diff-terminal">
                {diffLines.map((line, i) => {
                  let cls = "diff-ctx";
                  if (line.startsWith("+") && !line.startsWith("+++")) cls = "diff-add";
                  else if (line.startsWith("-") && !line.startsWith("---")) cls = "diff-del";
                  else if (line.startsWith("@@") || line.startsWith("diff --git")) cls = "diff-hunk";
                  return (
                    <div key={i} className={`diff-line ${cls}`}>
                      {line}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {activeTab === "checks" && (
          <div className="drawer-scroll">
            {Array.isArray(run?.warnings) && run.warnings.length > 0 && (
              <div className="drawer-banner error-banner" style={{ marginBottom: 12 }}>
                <AlertTriangle size={15} />
                <div>
                  <strong>Guardrail Warnings:</strong> {run.warnings.join(" | ")}
                </div>
              </div>
            )}

            <div className="checks-meta-grid">
              <div className="panel">
                <span className="muted-text">Tokens Used</span>
                <strong>
                  {run?.tokens?.inputTokens ?? 0} in / {run?.tokens?.outputTokens ?? 0} out
                </strong>
              </div>
              <div className="panel">
                <span className="muted-text">Execution Cost</span>
                <strong>{run?.costPaise ?? 0} paise</strong>
              </div>
            </div>

            {Array.isArray(run?.contextFiles) && run.contextFiles.length > 0 && (
              <div style={{ marginTop: 14 }}>
                <span className="muted-text" style={{ fontSize: 11 }}>
                  Context Files Sent to AI ({run.contextFiles.length})
                </span>
                <div className="repo-chip-list">
                  {run.contextFiles.map((file) => (
                    <span key={file} className="repo-chip">
                      {file}
                    </span>
                  ))}
                </div>
              </div>
            )}

            <div style={{ marginTop: 16 }}>
              <span className="muted-text" style={{ fontSize: 11 }}>
                Sandbox Verification Checks
              </span>
              {!Array.isArray(run?.checkOutputs) || run.checkOutputs.length === 0 ? (
                <p className="muted-text" style={{ marginTop: 8 }}>
                  No check outputs recorded yet.
                </p>
              ) : (
                <div className="check-cards">
                  {run.checkOutputs.map((chk, idx) => (
                    <div key={`${chk.name}-${idx}`} className="panel check-card">
                      <div className="panel-head">
                        <strong>{chk.name}</strong>
                        <span className={`status ${statusClass(chk.status)}`}>
                          <i /> {chk.status || "UNKNOWN"} ({chk.exitCode ?? "—"})
                        </span>
                      </div>
                      <span className="muted-text" style={{ fontSize: 10 }}>
                        Duration: {formatDuration(chk.durationMs)}
                      </span>
                      {chk.output && <pre className="check-output">{chk.output}</pre>}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </aside>
    </div>
  );
}
