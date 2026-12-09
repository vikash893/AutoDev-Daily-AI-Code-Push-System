import { useEffect, useState } from "react";
import {
  AlertTriangle,
  CalendarClock,
  FolderGit2,
  GitBranch,
  ListTodo,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Trash2,
  UserPlus,
  X,
} from "lucide-react";
import toast from "react-hot-toast";
import { getApiErrorMessage, githubApi, projectsApi } from "../services/api.js";

const INITIAL_FORM = {
  projectName: "",
  repoOwner: "",
  repoName: "",
  baseBranch: "main",
  conventions: "",
  githubToken: "",
  installCommand: "",
  lintCommand: "",
  testCommand: "",
  buildCommand: "",
  maxFiles: 10,
  maxLines: 2000,
  maxRetries: 2,
  timeoutSec: 600,
  dailyBudgetPaise: 5000,
  cron: "",
  timezone: "Asia/Kolkata",
  autonomy: "PR_ONLY",
};

export function CreateProjectModal({ open, onClose, onCreated }) {
  const [form, setForm] = useState(INITIAL_FORM);
  const [repos, setRepos] = useState([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    githubApi
      .listRepos()
      .then((d) => setRepos(d.repos || []))
      .catch(() => setRepos([]));
  }, [open]);

  if (!open) return null;

  function handleSelectRepo(fullName) {
    const selected = repos.find((r) => r.fullName === fullName);
    if (!selected) return;
    setForm((prev) => ({
      ...prev,
      projectName: prev.projectName || selected.name,
      repoOwner: selected.owner,
      repoName: selected.name,
      baseBranch: selected.defaultBranch || "main",
    }));
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setSaving(true);
    try {
      const payload = {
        ...form,
        maxFiles: Number(form.maxFiles),
        maxLines: Number(form.maxLines),
        maxRetries: Number(form.maxRetries),
        timeoutSec: Number(form.timeoutSec),
        dailyBudgetPaise: Number(form.dailyBudgetPaise),
      };
      if (!payload.githubToken.trim()) delete payload.githubToken;
      const data = await projectsApi.create(payload);
      toast.success(`Project "${data.project.projectName}" created`);
      setForm(INITIAL_FORM);
      onCreated?.(data.project);
      onClose();
    } catch (err) {
      toast.error(getApiErrorMessage(err, "Failed to create project"));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal modal-wide" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div>
            <h2>Create Project</h2>
            <p>Connect a GitHub repository and configure verification & worker limits.</p>
          </div>
          <button className="icon-button" onClick={onClose} aria-label="Close modal">
            <X size={18} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="modal-form">
          {repos.length > 0 && (
            <label>
              <span>Quick Pick from Connected GitHub Repos</span>
              <select defaultValue="" onChange={(e) => handleSelectRepo(e.target.value)}>
                <option value="" disabled>
                  Select a repository...
                </option>
                {repos.map((r) => (
                  <option key={r.id} value={r.fullName}>
                    {r.fullName} ({r.defaultBranch})
                  </option>
                ))}
              </select>
            </label>
          )}

          <div className="form-grid-2">
            <label>
              <span>Project Name</span>
              <input
                required
                placeholder="AutoDev Demo"
                value={form.projectName}
                onChange={(e) => setForm({ ...form, projectName: e.target.value })}
              />
            </label>
            <label>
              <span>Base Branch</span>
              <input
                required
                placeholder="main"
                value={form.baseBranch}
                onChange={(e) => setForm({ ...form, baseBranch: e.target.value })}
              />
            </label>
            <label>
              <span>Repo Owner</span>
              <input
                required
                placeholder="octocat"
                value={form.repoOwner}
                onChange={(e) => setForm({ ...form, repoOwner: e.target.value })}
              />
            </label>
            <label>
              <span>Repo Name</span>
              <input
                required
                placeholder="hello-world"
                value={form.repoName}
                onChange={(e) => setForm({ ...form, repoName: e.target.value })}
              />
            </label>
          </div>

          <label>
            <span>Project GitHub Token (optional if already connected in Settings)</span>
            <input
              type="password"
              placeholder="ghp_..."
              value={form.githubToken}
              onChange={(e) => setForm({ ...form, githubToken: e.target.value })}
            />
          </label>

          <div className="form-grid-2">
            <label>
              <span>Install Command</span>
              <input
                placeholder="npm ci"
                value={form.installCommand}
                onChange={(e) => setForm({ ...form, installCommand: e.target.value })}
              />
            </label>
            <label>
              <span>Lint Command</span>
              <input
                placeholder="npm run lint"
                value={form.lintCommand}
                onChange={(e) => setForm({ ...form, lintCommand: e.target.value })}
              />
            </label>
            <label>
              <span>Test Command</span>
              <input
                placeholder="npm test"
                value={form.testCommand}
                onChange={(e) => setForm({ ...form, testCommand: e.target.value })}
              />
            </label>
            <label>
              <span>Build Command</span>
              <input
                placeholder="npm run build"
                value={form.buildCommand}
                onChange={(e) => setForm({ ...form, buildCommand: e.target.value })}
              />
            </label>
          </div>

          <label>
            <span>Coding Conventions &amp; Guardrails (passed to Gemini)</span>
            <input
              placeholder="ES Modules, Prettier, strict Vitest coverage"
              value={form.conventions}
              onChange={(e) => setForm({ ...form, conventions: e.target.value })}
            />
          </label>

          <div className="form-grid-3">
            <label>
              <span>Autonomy</span>
              <select value={form.autonomy} onChange={(e) => setForm({ ...form, autonomy: e.target.value })}>
                <option value="PR_ONLY">PR_ONLY (default)</option>
                <option value="DRY_RUN">DRY_RUN</option>
                <option value="AUTO_MERGE_IF_GREEN">AUTO_MERGE_IF_GREEN</option>
                <option value="review">review (PR)</option>
                <option value="autonomous">autonomous</option>
                <option value="manual">manual (dry-run)</option>
              </select>
            </label>
            <label>
              <span>Max Retries</span>
              <input
                type="number"
                min={0}
                max={2}
                value={form.maxRetries}
                onChange={(e) => setForm({ ...form, maxRetries: e.target.value })}
              />
            </label>
            <label>
              <span>Daily Budget (paise)</span>
              <input
                type="number"
                min={0}
                value={form.dailyBudgetPaise}
                onChange={(e) => setForm({ ...form, dailyBudgetPaise: e.target.value })}
              />
            </label>
          </div>

          <div className="form-grid-2">
            <label>
              <span>Schedule Cron (optional)</span>
              <input
                placeholder="0 9 * * *"
                value={form.cron}
                onChange={(e) => setForm({ ...form, cron: e.target.value })}
              />
            </label>
            <label>
              <span>Timezone</span>
              <input
                placeholder="Asia/Kolkata"
                value={form.timezone}
                onChange={(e) => setForm({ ...form, timezone: e.target.value })}
              />
            </label>
          </div>

          <div className="modal-actions">
            <button type="button" className="secondary-button" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="primary-button" disabled={saving}>
              {saving ? "Creating..." : "Create Project"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export default function ProjectsPage({ projects, search, onRefresh, onOpenNewProject, onOpenTasks }) {
  const [invitingId, setInvitingId] = useState(null);
  const [reviewerEmail, setReviewerEmail] = useState("");
  const [busyId, setBusyId] = useState(null);

  const filtered = projects.filter((p) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      p.projectName.toLowerCase().includes(q) ||
      `${p.repoOwner}/${p.repoName}`.toLowerCase().includes(q)
    );
  });

  async function toggleActive(project) {
    if (project.isActive && !window.confirm(`Pause autonomous runs for "${project.projectName}"?`)) {
      return;
    }
    setBusyId(project.id);
    try {
      if (project.isActive) {
        await projectsApi.pause(project.id);
        toast.success(`Paused "${project.projectName}"`);
      } else {
        await projectsApi.resume(project.id);
        toast.success(`Resumed "${project.projectName}"`);
      }
      onRefresh();
    } catch (err) {
      toast.error(getApiErrorMessage(err, "Failed to update project status"));
    } finally {
      setBusyId(null);
    }
  }

  async function handleSyncPrs(project) {
    setBusyId(project.id);
    try {
      const res = await projectsApi.syncPrs(project.id);
      toast.success(`Checked ${res.checked || 0} PR(s), updated ${res.updated || 0}`);
      onRefresh();
    } catch (err) {
      toast.error(getApiErrorMessage(err, "Failed to sync PRs"));
    } finally {
      setBusyId(null);
    }
  }

  async function handleInviteReviewer(e, projectId) {
    e.preventDefault();
    if (!reviewerEmail.trim()) return;
    setBusyId(projectId);
    try {
      const res = await projectsApi.inviteReviewer(projectId, reviewerEmail.trim());
      toast.success(`Added reviewer ${res.reviewer?.email || reviewerEmail}`);
      setReviewerEmail("");
      setInvitingId(null);
      onRefresh();
    } catch (err) {
      toast.error(getApiErrorMessage(err, "Failed to invite reviewer"));
    } finally {
      setBusyId(null);
    }
  }

  async function handleDelete(project) {
    if (!window.confirm(`Delete project "${project.projectName}" and all its tasks/runs?`)) return;
    try {
      await projectsApi.remove(project.id);
      toast.success(`Deleted "${project.projectName}"`);
      onRefresh();
    } catch (err) {
      toast.error(getApiErrorMessage(err, "Failed to delete project"));
    }
  }

  return (
    <div>
      <div className="page-heading">
        <div>
          <h1>Projects</h1>
          <p>Repositories configured for autonomous planning, patching, and verification.</p>
        </div>
        <button className="primary-button" onClick={onOpenNewProject}>
          <Plus size={16} /> New Project
        </button>
      </div>

      {filtered.length === 0 ? (
        <div className="panel empty-state">
          <FolderGit2 size={28} />
          <p>No matching projects found.</p>
          <button className="primary-button" onClick={onOpenNewProject}>
            <Plus size={16} /> Add Repository Project
          </button>
        </div>
      ) : (
        <div className="cards-grid">
          {filtered.map((project) => (
            <div className="panel project-card" key={project.id}>
              {!project.isActive && (
                <div className="drawer-banner error-banner" style={{ marginBottom: 12, marginTop: 0 }}>
                  <AlertTriangle size={14} /> Project paused — scheduled and manual runs are halted.
                </div>
              )}
              <div className="panel-head">
                <div className="project-mini-left">
                  <div className="stat-icon purple">
                    <FolderGit2 size={18} />
                  </div>
                  <div>
                    <h3>{project.projectName}</h3>
                    <span className="muted-text">
                      {project.repoOwner}/{project.repoName}
                    </span>
                  </div>
                </div>
                <span className={`status ${project.isActive ? "success" : "failed"}`}>
                  <i /> {project.isActive ? "active" : "paused"}
                </span>
              </div>

              <div className="project-meta">
                <span>
                  <GitBranch size={13} /> {project.baseBranch}
                </span>
                <span>Autonomy: {project.autonomy}</span>
                <span>Max retries: {project.maxRetries}</span>
                <span>Budget: {project.dailyBudgetPaise ?? 5000} p/day</span>
                {project.cron && <span>Cron: {project.cron} ({project.timezone || "UTC"})</span>}
                {project.nextRunAt && (
                  <span>
                    <CalendarClock size={12} /> Next: {new Date(project.nextRunAt).toLocaleString()}
                  </span>
                )}
              </div>

              {Array.isArray(project.reviewers) && project.reviewers.length > 0 && (
                <div className="reviewer-row">
                  <span className="muted-text" style={{ fontSize: 10 }}>
                    Reviewers:
                  </span>
                  {project.reviewers.map((r) => (
                    <span key={r.id || r._id || r} className="repo-chip">
                      {r.email || r.name || String(r)}
                    </span>
                  ))}
                </div>
              )}

              {invitingId === project.id && (
                <form className="invite-inline" onSubmit={(e) => handleInviteReviewer(e, project.id)}>
                  <input
                    type="email"
                    required
                    placeholder="reviewer@autodev.local"
                    value={reviewerEmail}
                    onChange={(e) => setReviewerEmail(e.target.value)}
                  />
                  <button type="submit" className="primary-button small" disabled={busyId === project.id}>
                    Add
                  </button>
                  <button
                    type="button"
                    className="secondary-button small"
                    onClick={() => setInvitingId(null)}
                  >
                    Cancel
                  </button>
                </form>
              )}

              <div className="card-actions">
                <button className="primary-button small" onClick={() => onOpenTasks(project.id)}>
                  <ListTodo size={14} /> Tasks
                </button>
                <button
                  className="secondary-button small"
                  onClick={() => toggleActive(project)}
                  disabled={busyId === project.id}
                >
                  {project.isActive ? <Pause size={14} /> : <Play size={14} />}
                  {project.isActive ? "Pause" : "Resume"}
                </button>
                <button
                  className="secondary-button small"
                  onClick={() => handleSyncPrs(project)}
                  disabled={busyId === project.id}
                  title="Poll GitHub PR merge status"
                >
                  <RefreshCw size={14} /> Sync PRs
                </button>
                <button
                  className="secondary-button small"
                  onClick={() => setInvitingId(invitingId === project.id ? null : project.id)}
                  title="Invite Reviewer"
                >
                  <UserPlus size={14} />
                </button>
                <button className="danger-button small" onClick={() => handleDelete(project)}>
                  <Trash2 size={14} />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
