export function formatRelativeTime(dateInput) {
  if (!dateInput) return "—";
  const target = new Date(dateInput).getTime();
  if (Number.isNaN(target)) return "—";
  const diffSec = Math.round((target - Date.now()) / 1000);
  const abs = Math.abs(diffSec);

  if (abs < 45) return diffSec >= 0 ? "in moments" : "just now";
  const mins = Math.round(abs / 60);
  if (mins < 60) return diffSec >= 0 ? `in ${mins}m` : `${mins}m ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return diffSec >= 0 ? `in ${hours}h` : `${hours}h ago`;
  const days = Math.round(hours / 24);
  if (days < 30) return diffSec >= 0 ? `in ${days}d` : `${days}d ago`;
  return new Date(target).toLocaleDateString();
}

export function formatDateTime(dateInput) {
  if (!dateInput) return "—";
  const d = new Date(dateInput);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function formatDuration(ms) {
  if (!ms || ms <= 0) return "—";
  if (ms < 1000) return `${ms}ms`;
  const sec = (ms / 1000).toFixed(1);
  if (ms < 60000) return `${sec}s`;
  const mins = Math.floor(ms / 60000);
  const rem = Math.round((ms % 60000) / 1000);
  return `${mins}m ${rem}s`;
}

export function statusBadgeMeta(status) {
  const normalized = String(status || "").toLowerCase();
  switch (normalized) {
    case "completed":
    case "succeeded":
    case "approved":
    case "active":
    case "pr_created":
    case "pushed":
      return { label: normalized.replace(/_/g, " "), className: "badge badge-success" };
    case "awaiting_approval":
    case "ready_for_review":
    case "paused":
      return {
        label: normalized === "awaiting_approval" ? "ready for review" : normalized.replace(/_/g, " "),
        className: "badge badge-warning",
      };
    case "running":
    case "queued":
    case "analyzing":
    case "generating":
    case "reviewing":
    case "testing":
    case "fixing":
    case "delivering":
    case "scheduled":
      return { label: normalized.replace(/_/g, " "), className: "badge badge-info" };
    case "failed":
    case "needs_human":
    case "changes_requested":
    case "rejected":
      return { label: normalized.replace(/_/g, " "), className: "badge badge-danger" };
    default:
      return { label: normalized || "unknown", className: "badge" };
  }
}