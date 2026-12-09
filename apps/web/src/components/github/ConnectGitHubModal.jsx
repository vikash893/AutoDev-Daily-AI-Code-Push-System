import { useState } from "react";
import { GitHubIcon } from "../common/Icons.jsx";
import { authApi, extractErrorMessage, githubApi } from "../../services/api.js";
import { useAuth, useToast } from "../../context/AuthContext.jsx";

export default function ConnectGitHubModal({ open, onClose, onConnected }) {
  const { refreshUser } = useAuth();
  const { notify } = useToast();
  const [token, setToken] = useState("");
  const [submitting, setSubmitting] = useState(false);

  if (!open) return null;

  const handleOAuthConnect = async () => {
    try {
      const data = await authApi.getOAuthStartUrl("github", "link", "/repositories");
      window.location.href = data.url;
    } catch (err) {
      notify(extractErrorMessage(err), "error");
    }
  };

  const handleTokenConnect = async (e) => {
    e.preventDefault();
    if (!token.trim()) return;
    setSubmitting(true);
    try {
      const res = await githubApi.connectToken(token.trim());
      await refreshUser();
      notify(
        `Connected @${res.connection.username} and synced ${res.repositoriesCount} repositories`,
        "success",
      );
      setToken("");
      onConnected?.(res);
      onClose();
    } catch (err) {
      notify(extractErrorMessage(err, "Failed to verify GitHub token"), "error");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="panel-header">
          <div className="row">
            <GitHubIcon size={17} />
            <h3 style={{ fontSize: 15 }}>Connect GitHub Account</h3>
          </div>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>
            Close
          </button>
        </div>

        <div className="panel-body stack">
          <p style={{ color: "var(--text-secondary)", fontSize: 13 }}>
            Authorize AutoDev to list your accessible repositories, read target
            branches, and prepare pull requests for your approval.
          </p>

          <button
            type="button"
            className="btn btn-primary btn-lg"
            style={{ width: "100%" }}
            onClick={handleOAuthConnect}
          >
            <GitHubIcon size={16} />
            <span>Authorize via GitHub OAuth</span>
          </button>

          <div className="divider-text">OR CONNECT WITH ACCESS TOKEN</div>

          <form onSubmit={handleTokenConnect} className="stack">
            <div className="field">
              <label className="field-label">
                GitHub Personal Access Token (Classic or Fine-Grained)
              </label>
              <input
                type="password"
                className="input mono"
                placeholder="ghp_xxxxxxxxxxxxxxxxxxxx or github_pat_..."
                value={token}
                onChange={(e) => setToken(e.target.value)}
                required
              />
              <span className="field-hint">
                Encrypted at rest with AES-256-GCM. Grant <code>repo</code> (or{" "}
                <code>Contents: Read & Write</code> + <code>Pull requests: Read & Write</code>)
                permissions.
              </span>
            </div>

            <div className="row" style={{ justifyContent: "flex-end" }}>
              <button type="button" className="btn btn-secondary" onClick={onClose}>
                Cancel
              </button>
              <button
                type="submit"
                className="btn btn-accent"
                disabled={submitting || !token.trim()}
              >
                {submitting ? "Verifying & Syncing..." : "Connect & Sync Repos"}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}
