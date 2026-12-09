import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { BranchIcon, ExternalLinkIcon, SparkleIcon } from "../common/Icons.jsx";
import { useToast } from "../../context/AuthContext.jsx";
import { extractErrorMessage, reposApi } from "../../services/api.js";
import { formatRelativeTime } from "../../utils/format.js";

export default function RepoExplorerDrawer({ repository, onClose, onBranchUpdated }) {
  const navigate = useNavigate();
  const { notify } = useToast();
  const [tab, setTab] = useState("files");
  const [branches, setBranches] = useState([]);
  const [selectedBranch, setSelectedBranch] = useState(
    repository?.selectedBranch || repository?.defaultBranch || "main",
  );
  const [tree, setTree] = useState([]);
  const [activeFile, setActiveFile] = useState(null);
  const [commits, setCommits] = useState([]);
  const [commitsPage, setCommitsPage] = useState(1);
  const [commitsPagination, setCommitsPagination] = useState(null);
  const [backlogText, setBacklogText] = useState("");
  const [backlogEligibility, setBacklogEligibility] = useState([]);
  const [backlogDesc, setBacklogDesc] = useState("");
  const [generatingBacklog, setGeneratingBacklog] = useState(false);
  const [savingBacklog, setSavingBacklog] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!repository) return;
    const initialBranch =
      repository.selectedBranch || repository.defaultBranch || "main";
    setSelectedBranch(initialBranch);
    setActiveFile(null);
    setCommitsPage(1);

    (async () => {
      setLoading(true);
      setError("");
      try {
        const [branchData, treeData, commitsData] = await Promise.all([
          reposApi.branches(repository.id),
          reposApi.tree(repository.id, initialBranch),
          reposApi.commits(repository.id, {
            branch: initialBranch,
            page: 1,
            perPage: 15,
          }),
        ]);
        setBranches(branchData.branches || []);
        setTree(treeData.tree || []);
        setCommits(commitsData.commits || []);
        setCommitsPagination(commitsData.pagination || null);
      } catch (err) {
        setError(extractErrorMessage(err));
      } finally {
        setLoading(false);
      }
    })();
  }, [repository]);

  if (!repository) return null;

  const handleBranchChange = async (branchName) => {
    setSelectedBranch(branchName);
    setActiveFile(null);
    setCommitsPage(1);
    setLoading(true);
    try {
      await reposApi.update(repository.id, { selectedBranch: branchName });
      onBranchUpdated?.(repository.id, branchName);
      const [treeData, commitsData] = await Promise.all([
        reposApi.tree(repository.id, branchName),
        reposApi.commits(repository.id, {
          branch: branchName,
          page: 1,
          perPage: 15,
        }),
      ]);
      setTree(treeData.tree || []);
      setCommits(commitsData.commits || []);
      setCommitsPagination(commitsData.pagination || null);
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  const handleCommitsPage = async (nextPage) => {
    setLoading(true);
    try {
      const commitsData = await reposApi.commits(repository.id, {
        branch: selectedBranch,
        page: nextPage,
        perPage: 15,
      });
      setCommits(commitsData.commits || []);
      setCommitsPagination(commitsData.pagination || null);
      setCommitsPage(nextPage);
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  const handleOpenFile = async (filePath) => {
    setLoading(true);
    try {
      const fileData = await reposApi.contents(
        repository.id,
        filePath,
        selectedBranch,
      );
      setActiveFile(fileData);
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  const handleOpenBacklog = async () => {
    setTab("backlog");
    setError("");
    try {
      const res = await reposApi.getBacklog(repository.id, selectedBranch);
      setBacklogText(JSON.stringify(res.backlog, null, 2));
      setBacklogEligibility(res.tasksWithEligibility || []);
    } catch (err) {
      setError(extractErrorMessage(err));
    }
  };

  const handleGenerateBacklog = async () => {
    if (backlogDesc.trim().length < 10) {
      notify("Describe your project goals in at least 10 characters", "error");
      return;
    }
    setGeneratingBacklog(true);
    setError("");
    try {
      const res = await reposApi.generateBacklog(repository.id, {
        description: backlogDesc.trim(),
        branch: selectedBranch,
        maxTasks: 6,
      });
      setBacklogText(JSON.stringify(res.backlog, null, 2));
      setBacklogEligibility(res.tasksWithEligibility || []);
      notify("AI drafted tasks.json backlog — review and save below", "success");
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setGeneratingBacklog(false);
    }
  };

  const handleSaveBacklog = async (commitToGitHub = false) => {
    setSavingBacklog(true);
    setError("");
    try {
      const parsed = JSON.parse(backlogText);
      const res = await reposApi.saveBacklog(repository.id, {
        backlog: parsed,
        branch: selectedBranch,
        commitToGitHub,
      });
      setBacklogText(JSON.stringify(res.backlog, null, 2));
      setBacklogEligibility(res.tasksWithEligibility || []);
      notify(
        res.delivery?.pullRequest
          ? `Committed tasks.json and opened Draft PR #${res.delivery.pullRequest.number}`
          : "Validated and saved tasks.json backlog",
        "success",
      );
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setSavingBacklog(false);
    }
  };

  const filesOnly = tree.filter((item) => item.type === "blob").slice(0, 250);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="drawer-card" onClick={(e) => e.stopPropagation()}>
        <div className="panel-header">
          <div>
            <div className="row">
              <h3 style={{ fontSize: 15 }}>{repository.fullName}</h3>
              <span className="badge">{repository.visibility}</span>
            </div>
            <p style={{ fontSize: 12, color: "var(--text-secondary)", marginTop: 2 }}>
              {repository.description || "No repository description"}
            </p>
          </div>
          <div className="row">
            <a
              href={repository.htmlUrl}
              target="_blank"
              rel="noreferrer"
              className="btn btn-secondary btn-sm"
            >
              <span>GitHub</span>
              <ExternalLinkIcon size={12} />
            </a>
            <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>
              Close
            </button>
          </div>
        </div>

        <div
          className="row-between"
          style={{
            padding: "0.7rem 1.125rem",
            borderBottom: "1px solid var(--border)",
            background: "var(--bg-elevated)",
          }}
        >
          <div className="row">
            <BranchIcon size={14} />
            <span style={{ fontSize: 12, color: "var(--text-secondary)" }}>
              Working Branch:
            </span>
            <select
              className="select"
              style={{ width: 190, padding: "0.28rem 0.55rem" }}
              value={selectedBranch}
              onChange={(e) => handleBranchChange(e.target.value)}
            >
              {branches.length === 0 ? (
                <option value={selectedBranch}>{selectedBranch}</option>
              ) : (
                branches.map((b) => (
                  <option key={b.name} value={b.name}>
                    {b.name} {b.isDefault ? "(default)" : ""}
                  </option>
                ))
              )}
            </select>
          </div>

          <div className="row" style={{ gap: 4 }}>
            <button
              type="button"
              className={`btn btn-sm ${tab === "files" ? "btn-secondary" : "btn-ghost"}`}
              onClick={() => setTab("files")}
            >
              Files ({filesOnly.length})
            </button>
            <button
              type="button"
              className={`btn btn-sm ${tab === "commits" ? "btn-secondary" : "btn-ghost"}`}
              onClick={() => setTab("commits")}
            >
              Commits ({commits.length})
            </button>
            <button
              type="button"
              className={`btn btn-sm ${tab === "backlog" ? "btn-secondary" : "btn-ghost"}`}
              onClick={handleOpenBacklog}
            >
              tasks.json
            </button>
          </div>
        </div>

        <div style={{ flex: 1, overflowY: "auto", padding: "1rem 1.125rem" }}>
          {error && (
            <div
              className="panel"
              style={{
                padding: "0.75rem",
                marginBottom: "0.85rem",
                borderColor: "rgba(239,68,68,0.4)",
                color: "var(--danger)",
              }}
            >
              {error}
            </div>
          )}

          {loading ? (
            <div style={{ color: "var(--text-muted)", padding: "1.5rem 0" }}>
              Loading live repository data from GitHub...
            </div>
          ) : tab === "files" ? (
            activeFile ? (
              <div className="stack">
                <div className="row-between">
                  <span className="mono" style={{ fontSize: 12.5 }}>
                    {activeFile.path}
                  </span>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => setActiveFile(null)}
                  >
                    Back to File Tree
                  </button>
                </div>
                <pre
                  className="log-terminal mono"
                  style={{ maxHeight: "65vh", margin: 0, overflowX: "auto" }}
                >
                  {activeFile.content}
                </pre>
              </div>
            ) : filesOnly.length === 0 ? (
              <div className="empty-state">
                This branch currently has no files.
              </div>
            ) : (
              <div className="panel" style={{ overflow: "hidden" }}>
                {filesOnly.map((item) => (
                  <div
                    key={item.path}
                    onClick={() => handleOpenFile(item.path)}
                    className="row-between"
                    style={{
                      padding: "0.5rem 0.85rem",
                      borderBottom: "1px solid var(--border)",
                      cursor: "pointer",
                      fontSize: 12.5,
                    }}
                  >
                    <span className="mono">{item.path}</span>
                    <span style={{ fontSize: 11, color: "var(--text-muted)" }}>
                      {item.size ? `${(item.size / 1024).toFixed(1)} KB` : ""}
                    </span>
                  </div>
                ))}
              </div>
            )
          ) : tab === "backlog" ? (
            <div className="stack">
              <div className="panel panel-body stack" style={{ background: "var(--bg-canvas)" }}>
                <div className="field">
                  <label className="field-label">
                    AI Backlog Generator (Gemini drafts structured tasks.json)
                  </label>
                  <textarea
                    className="textarea"
                    style={{ minHeight: 68 }}
                    placeholder="Describe what this repository should build next (e.g., Add REST endpoints, Zod validation, and unit tests)..."
                    value={backlogDesc}
                    onChange={(e) => setBacklogDesc(e.target.value)}
                  />
                </div>
                <div className="row" style={{ justifyContent: "flex-end" }}>
                  <button
                    type="button"
                    className="btn btn-accent btn-sm"
                    disabled={generatingBacklog}
                    onClick={handleGenerateBacklog}
                  >
                    <SparkleIcon size={13} />
                    <span>
                      {generatingBacklog ? "Drafting Backlog..." : "Generate Backlog with AI"}
                    </span>
                  </button>
                </div>
              </div>

              {backlogEligibility.length > 0 && (
                <div className="stack" style={{ gap: "0.45rem" }}>
                  <div className="field-label">
                    Task Eligibility & Dependency Order ({backlogEligibility.length})
                  </div>
                  {backlogEligibility.map((t) => (
                    <div
                      key={t.id}
                      className="panel row-between"
                      style={{ padding: "0.55rem 0.8rem", flexWrap: "wrap" }}
                      title={t.ineligibleReason || "Eligible for next autonomous run"}
                    >
                      <div style={{ minWidth: 0 }}>
                        <div className="row">
                          <code className="badge mono">{t.id}</code>
                          <span style={{ fontWeight: 500, fontSize: 12.5 }}>{t.title}</span>
                          <span className="badge">P{t.priority}</span>
                        </div>
                        {t.dependsOn?.length > 0 && (
                          <div style={{ fontSize: 11, color: "var(--text-muted)", marginTop: 3 }}>
                            Depends on: {t.dependsOn.join(", ")}
                          </div>
                        )}
                      </div>
                      <div className="row">
                        <span
                          className={
                            t.eligible ? "badge badge-success" : "badge badge-warning"
                          }
                        >
                          {t.eligible ? "Eligible" : t.ineligibleReason || t.status}
                        </span>
                        {t.eligible && (
                          <button
                            type="button"
                            className="btn btn-primary btn-sm"
                            onClick={() => {
                              onClose();
                              navigate(
                                `/workspace?prompt=${encodeURIComponent(
                                  `${t.title}: ${t.description}${
                                    t.acceptance?.length
                                      ? `\nAcceptance criteria:\n- ${t.acceptance.join("\n- ")}`
                                      : ""
                                  }`,
                                )}`,
                              );
                            }}
                          >
                            Run Task →
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <div className="field">
                <label className="field-label">tasks.json Editor (Schema & Cycle Validated)</label>
                <textarea
                  className="textarea mono"
                  style={{ minHeight: 240, fontSize: 12 }}
                  value={backlogText}
                  onChange={(e) => setBacklogText(e.target.value)}
                />
              </div>

              <div className="row" style={{ justifyContent: "flex-end", flexWrap: "wrap" }}>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={savingBacklog}
                  onClick={() => handleSaveBacklog(false)}
                >
                  Validate & Save
                </button>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={savingBacklog}
                  onClick={() => handleSaveBacklog(true)}
                >
                  Save & Open Draft PR on GitHub
                </button>
              </div>
            </div>
          ) : commits.length === 0 ? (
            <div className="empty-state">No commits found on this branch.</div>
          ) : (
            <div className="stack" style={{ gap: "0.6rem" }}>
              {commits.map((c) => (
                <div
                  key={c.sha}
                  className="panel"
                  style={{ padding: "0.75rem 0.9rem" }}
                >
                  <div className="row-between">
                    <span style={{ fontWeight: 500, fontSize: 13 }}>
                      {c.message.split("\n")[0]}
                    </span>
                    <a
                      href={c.htmlUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="mono badge"
                    >
                      {c.sha.slice(0, 7)}
                    </a>
                  </div>
                  <div
                    style={{
                      fontSize: 11.5,
                      color: "var(--text-muted)",
                      marginTop: 4,
                    }}
                  >
                    {c.authorName} · {formatRelativeTime(c.date)}
                  </div>
                </div>
              ))}
              {commitsPagination && (
                <div className="row-between" style={{ paddingTop: "0.5rem" }}>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={!commitsPagination.hasPrevPage}
                    onClick={() => handleCommitsPage(commitsPage - 1)}
                  >
                    Previous
                  </button>
                  <span style={{ fontSize: 12, color: "var(--text-muted)" }}>
                    Page {commitsPage}
                  </span>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={!commitsPagination.hasNextPage}
                    onClick={() => handleCommitsPage(commitsPage + 1)}
                  >
                    Next
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
