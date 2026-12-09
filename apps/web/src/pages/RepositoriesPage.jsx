import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  BranchIcon,
  ExternalLinkIcon,
  GitHubIcon,
  RefreshIcon,
  SparkleIcon,
} from "../components/common/Icons.jsx";
import Pagination from "../components/common/Pagination.jsx";
import ConnectGitHubModal from "../components/github/ConnectGitHubModal.jsx";
import RepoExplorerDrawer from "../components/github/RepoExplorerDrawer.jsx";
import { useAuth, useToast } from "../context/AuthContext.jsx";
import { extractErrorMessage, reposApi } from "../services/api.js";
import { formatRelativeTime } from "../utils/format.js";

export default function RepositoriesPage() {
  const { user } = useAuth();
  const { notify } = useToast();
  const navigate = useNavigate();

  const [repositories, setRepositories] = useState([]);
  const [languages, setLanguages] = useState([]);
  const [summary, setSummary] = useState({
    total: 0,
    connected: 0,
    selected: 0,
  });
  const [search, setSearch] = useState("");
  const [languageFilter, setLanguageFilter] = useState("all");
  const [visibilityFilter, setVisibilityFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(15);
  const [pagination, setPagination] = useState(null);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [connectOpen, setConnectOpen] = useState(false);
  const [inspectedRepo, setInspectedRepo] = useState(null);

  const githubConnected = user?.githubConnection?.status === "connected";

  const fetchRepos = useCallback(async () => {
    setLoading(true);
    try {
      const params = { page, limit };
      if (search.trim()) params.q = search.trim();
      if (languageFilter !== "all") params.language = languageFilter;
      if (visibilityFilter !== "all") params.visibility = visibilityFilter;
      if (statusFilter === "connected") params.connected = "true";
      if (statusFilter === "selected") params.selected = "true";

      const res = await reposApi.list(params);
      setRepositories(res.repositories || []);
      setLanguages(res.languages || []);
      setPagination(res.pagination || null);
      setSummary(res.summary || { total: 0, connected: 0, selected: 0 });
    } catch (err) {
      notify(extractErrorMessage(err), "error");
    } finally {
      setLoading(false);
    }
  }, [page, limit, search, languageFilter, visibilityFilter, statusFilter, notify]);

  // Reset to page 1 when filters or search change
  useEffect(() => {
    setPage(1);
  }, [search, languageFilter, visibilityFilter, statusFilter, limit]);

  useEffect(() => {
    fetchRepos();
  }, [fetchRepos]);

  const handleSync = async () => {
    if (!githubConnected) {
      setConnectOpen(true);
      return;
    }
    setSyncing(true);
    try {
      const res = await reposApi.sync();
      notify(`Synced ${res.count} repositories from GitHub`, "success");
      await fetchRepos();
    } catch (err) {
      notify(extractErrorMessage(err), "error");
    } finally {
      setSyncing(false);
    }
  };

  const handleToggleSelect = async (repo) => {
    try {
      const next = !repo.isSelected;
      await reposApi.update(repo.id, { isSelected: next });
      setRepositories((prev) =>
        prev.map((r) =>
          r.id === repo.id
            ? { ...r, isSelected: next, isConnected: next ? true : r.isConnected }
            : r,
        ),
      );
      setSummary((prev) => ({
        ...prev,
        selected: prev.selected + (next ? 1 : -1),
      }));
    } catch (err) {
      notify(extractErrorMessage(err), "error");
    }
  };

  const handleToggleConnect = async (repo) => {
    try {
      const next = !repo.isConnected;
      await reposApi.update(repo.id, { isConnected: next });
      setRepositories((prev) =>
        prev.map((r) =>
          r.id === repo.id
            ? { ...r, isConnected: next, isSelected: next ? r.isSelected : false }
            : r,
        ),
      );
      await fetchRepos();
    } catch (err) {
      notify(extractErrorMessage(err), "error");
    }
  };

  const handleSelectAllVisible = async () => {
    const ids = repositories.map((r) => r.id);
    if (!ids.length) return;
    const allSelected = repositories.every((r) => r.isSelected);
    await reposApi.bulkSelect({
      repositoryIds: ids,
      isSelected: !allSelected,
    });
    await fetchRepos();
  };

  const handleTogglePause = async (repo) => {
    try {
      const nextActive = repo.active === false;
      if (nextActive) {
        await reposApi.resume(repo.id);
        notify(`Resumed autonomous runs for ${repo.fullName}`, "success");
      } else {
        await reposApi.pause(repo.id);
        notify(`Paused autonomous runs for ${repo.fullName}`, "info");
      }
      setRepositories((prev) =>
        prev.map((r) => (r.id === repo.id ? { ...r, active: nextActive } : r)),
      );
    } catch (err) {
      notify(extractErrorMessage(err), "error");
    }
  };

  const selectedRepos = repositories.filter((r) => r.isSelected);

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Repositories</h1>
          <p className="page-subtitle">
            Connect, inspect, and select one or multiple GitHub repositories for
            autonomous tasks.
          </p>
        </div>

        <div className="row">
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => setConnectOpen(true)}
          >
            <GitHubIcon size={15} />
            <span>
              {githubConnected
                ? `@${user.githubConnection.username}`
                : "Connect GitHub"}
            </span>
          </button>

          <button
            type="button"
            className="btn btn-secondary"
            onClick={handleSync}
            disabled={syncing}
          >
            <RefreshIcon size={14} />
            <span>{syncing ? "Syncing..." : "Sync from GitHub"}</span>
          </button>

          {summary.selected > 0 && (
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => navigate("/workspace")}
            >
              <SparkleIcon size={14} />
              <span>Assign Task ({summary.selected})</span>
            </button>
          )}
        </div>
      </div>

      {/* Filters Toolbar */}
      <div
        className="panel panel-body row"
        style={{
          marginBottom: "1rem",
          flexWrap: "wrap",
          gap: "0.75rem",
        }}
      >
        <input
          type="text"
          className="input"
          style={{ flex: 1, minWidth: 220 }}
          placeholder="Search repositories by name, owner, or description..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />

        <select
          className="select"
          style={{ width: 155 }}
          value={languageFilter}
          onChange={(e) => setLanguageFilter(e.target.value)}
        >
          <option value="all">All Languages</option>
          {languages.map((lang) => (
            <option key={lang} value={lang}>
              {lang}
            </option>
          ))}
        </select>

        <select
          className="select"
          style={{ width: 145 }}
          value={visibilityFilter}
          onChange={(e) => setVisibilityFilter(e.target.value)}
        >
          <option value="all">All Visibility</option>
          <option value="public">Public</option>
          <option value="private">Private</option>
        </select>

        <select
          className="select"
          style={{ width: 165 }}
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
        >
          <option value="all">All ({summary.total})</option>
          <option value="connected">Connected ({summary.connected})</option>
          <option value="selected">Selected ({summary.selected})</option>
        </select>
      </div>

      {/* Multi-selection floating summary banner */}
      {selectedRepos.length > 0 && (
        <div
          className="panel row-between"
          style={{
            padding: "0.7rem 1.125rem",
            marginBottom: "1rem",
            background: "var(--accent-soft)",
            borderColor: "rgba(59,130,246,0.3)",
            flexWrap: "wrap",
          }}
        >
          <span style={{ fontSize: 13 }}>
            <strong>{selectedRepos.length}</strong>{" "}
            {selectedRepos.length === 1 ? "repository" : "repositories"} selected
            for isolated task execution:{" "}
            <span className="mono" style={{ fontSize: 12 }}>
              {selectedRepos.map((r) => r.name).join(", ")}
            </span>
          </span>
          <button
            type="button"
            className="btn btn-accent btn-sm"
            onClick={() => navigate("/workspace")}
          >
            Open in AI Workspace →
          </button>
        </div>
      )}

      {/* Repository Table */}
      <div className="panel" style={{ overflowX: "auto" }}>
        {loading ? (
          <div className="empty-state">Loading repositories...</div>
        ) : repositories.length === 0 ? (
          <div className="empty-state">
            <GitHubIcon size={24} />
            <div style={{ fontWeight: 500, color: "var(--text-primary)" }}>
              {githubConnected
                ? "No matching repositories found"
                : "GitHub account not connected yet"}
            </div>
            <p style={{ fontSize: 13, maxWidth: 420 }}>
              {githubConnected
                ? "Click 'Sync from GitHub' to fetch your latest accessible repositories or adjust your search filters."
                : "Connect your GitHub account via OAuth or Personal Access Token to view and manage your repositories."}
            </p>
            <button
              type="button"
              className="btn btn-primary"
              onClick={githubConnected ? handleSync : () => setConnectOpen(true)}
            >
              {githubConnected ? "Sync Repositories" : "Connect GitHub"}
            </button>
          </div>
        ) : (
          <table className="data-table">
            <thead>
              <tr>
                <th style={{ width: 38 }}>
                  <input
                    type="checkbox"
                    checked={
                      repositories.length > 0 &&
                      repositories.every((r) => r.isSelected)
                    }
                    onChange={handleSelectAllVisible}
                    title="Select all visible repositories"
                  />
                </th>
                <th>Repository</th>
                <th>Language</th>
                <th>Visibility</th>
                <th>Target Branch</th>
                <th>Updated</th>
                <th style={{ textAlign: "right" }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {repositories.map((repo) => (
                <tr key={repo.id}>
                  <td>
                    <input
                      type="checkbox"
                      checked={Boolean(repo.isSelected)}
                      onChange={() => handleToggleSelect(repo)}
                    />
                  </td>
                  <td>
                    <div className="row">
                      <span style={{ fontWeight: 600 }}>{repo.owner}/</span>
                      <span style={{ fontWeight: 600, color: "var(--accent)" }}>
                        {repo.name}
                      </span>
                      <a
                        href={repo.htmlUrl}
                        target="_blank"
                        rel="noreferrer"
                        title="Open on GitHub"
                        style={{ color: "var(--text-muted)" }}
                      >
                        <ExternalLinkIcon size={12} />
                      </a>
                    </div>
                    {repo.description && (
                      <div
                        style={{
                          fontSize: 12,
                          color: "var(--text-secondary)",
                          marginTop: 2,
                          maxWidth: 380,
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                        }}
                      >
                        {repo.description}
                      </div>
                    )}
                  </td>
                  <td>
                    {repo.language ? (
                      <span className="badge">{repo.language}</span>
                    ) : (
                      <span style={{ color: "var(--text-muted)" }}>—</span>
                    )}
                  </td>
                  <td>
                    <span
                      className={
                        repo.visibility === "private"
                          ? "badge badge-warning"
                          : "badge"
                      }
                    >
                      {repo.visibility}
                    </span>
                  </td>
                  <td>
                    <span className="row mono" style={{ fontSize: 12 }}>
                      <BranchIcon size={13} />
                      <span>{repo.selectedBranch || repo.defaultBranch}</span>
                    </span>
                  </td>
                  <td style={{ color: "var(--text-muted)", fontSize: 12 }}>
                    {formatRelativeTime(repo.repoUpdatedAt)}
                  </td>
                  <td style={{ textAlign: "right" }}>
                    <div
                      className="row"
                      style={{ justifyContent: "flex-end", gap: "0.4rem" }}
                    >
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => setInspectedRepo(repo)}
                      >
                        Explore Files & Branches
                      </button>
                      <button
                        type="button"
                        className={`btn btn-sm ${repo.active === false ? "btn-accent" : "btn-danger"}`}
                        onClick={() => handleTogglePause(repo)}
                        title={
                          repo.active === false
                            ? "Resume autonomous runs"
                            : "Pause autonomous runs (kill switch)"
                        }
                      >
                        {repo.active === false ? "Resume" : "Pause"}
                      </button>
                      <button
                        type="button"
                        className={`btn btn-sm ${repo.isConnected ? "btn-ghost" : "btn-accent"}`}
                        onClick={() => handleToggleConnect(repo)}
                      >
                        {repo.isConnected ? "Disconnect" : "Connect"}
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <Pagination
          pagination={pagination}
          onPageChange={setPage}
          onLimitChange={setLimit}
        />
      </div>

      <ConnectGitHubModal
        open={connectOpen}
        onClose={() => setConnectOpen(false)}
        onConnected={fetchRepos}
      />

      <RepoExplorerDrawer
        repository={inspectedRepo}
        onClose={() => setInspectedRepo(null)}
        onBranchUpdated={(repoId, newBranch) => {
          setRepositories((prev) =>
            prev.map((r) =>
              r.id === repoId ? { ...r, selectedBranch: newBranch } : r,
            ),
          );
        }}
      />
    </div>
  );
}