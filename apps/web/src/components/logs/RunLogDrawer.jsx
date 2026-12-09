import { useEffect, useRef, useState } from "react";
import { ExternalLink, RefreshCw, Square, Terminal, X } from "lucide-react";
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
  const logEndRef = useRef(null);

  useEffect(() => {
    logEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [logs]);

  useEffect(() => {
    if (!runId) return undefined;
    let active = true;
    const controller = new AbortController();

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

  return (
    <div className="drawer-backdrop" onClick={onClose}>
      <aside className="drawer" onClick={(e) => e.stopPropagation()}>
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
              {run?.costPaise ?? 0} paise
            </p>
          </div>

          <div className="drawer-actions">
            <button className="icon-button" onClick={handleRefresh} title="Refresh">
              <RefreshCw size={16} />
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

        <div className="log-terminal">
          {loading ? (
            <div className="log-empty">Loading execution logs...</div>
          ) : logs.length === 0 ? (
            <div className="log-empty">Waiting for worker logs...</div>
          ) : (
            logs.map((entry, idx) => (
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
      </aside>
    </div>
  );
}
