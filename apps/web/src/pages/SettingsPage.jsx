import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, GitBranch, KeyRound, ShieldAlert, Sparkles } from "lucide-react";
import toast from "react-hot-toast";
import { useAuth } from "../context/AuthContext.jsx";
import { adminApi, authApi, getApiErrorMessage, githubApi } from "../services/api.js";

export default function SettingsPage() {
  const { user, refreshUser } = useAuth();
  const [token, setToken] = useState("");
  const [connecting, setConnecting] = useState(false);
  const [repos, setRepos] = useState([]);
  const [geminiKey, setGeminiKey] = useState("");
  const [savingAiKey, setSavingAiKey] = useState(false);

  const [adminStats, setAdminStats] = useState(null);
  const [limits, setLimits] = useState(null);
  const [adminProjects, setAdminProjects] = useState([]);
  const [savingLimits, setSavingLimits] = useState(false);

  const loadGithubRepos = useCallback(async () => {
    try {
      const data = await githubApi.listRepos();
      setRepos(data.repos || []);
    } catch {
      setRepos([]);
    }
  }, []);

  const loadAdmin = useCallback(async () => {
    if (user?.role !== "admin") return;
    try {
      const [s, l, p] = await Promise.all([
        adminApi.stats(),
        adminApi.limits(),
        adminApi.listProjects(),
      ]);
      setAdminStats(s.stats);
      setLimits(l.limits);
      setAdminProjects(p.projects || []);
    } catch {
      // Ignore if admin data unavailable
    }
  }, [user?.role]);

  useEffect(() => {
    if (user?.githubConnected) {
      loadGithubRepos();
    }
    loadAdmin();
  }, [user?.githubConnected, loadGithubRepos, loadAdmin]);

  async function handleConnectGithub(e) {
    e.preventDefault();
    setConnecting(true);
    try {
      const data = await githubApi.connect({ token: token.trim() });
      setToken("");
      setRepos(data.github?.repos || []);
      await refreshUser();
      toast.success(`Connected GitHub account @${data.github?.login}`);
    } catch (err) {
      toast.error(getApiErrorMessage(err, "Failed to connect GitHub"));
    } finally {
      setConnecting(false);
    }
  }

  async function handleSaveGeminiKey(e) {
    e.preventDefault();
    setSavingAiKey(true);
    try {
      await authApi.saveAiKey(geminiKey.trim());
      setGeminiKey("");
      await refreshUser();
      toast.success("Gemini API key encrypted and stored securely");
    } catch (err) {
      toast.error(getApiErrorMessage(err, "Failed to save Gemini API key"));
    } finally {
      setSavingAiKey(false);
    }
  }

  async function handleToggleAdminProject(proj) {
    try {
      await adminApi.updateProject(proj.id, { isActive: !proj.isActive });
      toast.success(proj.isActive ? `Paused ${proj.projectName}` : `Resumed ${proj.projectName}`);
      await loadAdmin();
    } catch (err) {
      toast.error(getApiErrorMessage(err, "Failed to update project"));
    }
  }

  async function handleSaveLimits(e) {
    e.preventDefault();
    setSavingLimits(true);
    try {
      const res = await adminApi.updateLimits({
        maxActiveRuns: Number(limits.maxActiveRuns),
        maxProjectsPerUser: Number(limits.maxProjectsPerUser),
        maxTasksPerProject: Number(limits.maxTasksPerProject),
      });
      setLimits(res.limits);
      toast.success("Platform limits updated");
    } catch (err) {
      toast.error(getApiErrorMessage(err, "Failed to update limits"));
    } finally {
      setSavingLimits(false);
    }
  }

  async function handleToggleKillSwitch() {
    try {
      const nextEnabled = !limits.killSwitch;
      const res = await adminApi.setKillSwitch(nextEnabled);
      setLimits((prev) => ({ ...prev, killSwitch: res.enabled }));
      toast.success(res.enabled ? "Global Kill Switch ACTIVATED" : "Global Kill Switch deactivated");
    } catch (err) {
      toast.error(getApiErrorMessage(err, "Failed to toggle kill switch"));
    }
  }

  return (
    <div>
      <div className="page-heading">
        <div>
          <h1>Settings & Controls</h1>
          <p>Manage GitHub credentials, account status, and platform safety controls.</p>
        </div>
      </div>

      <div className="dashboard-grid">
        <section className="panel">
          <div className="panel-head">
            <div>
              <h3>GitHub Integration</h3>
              <span>Encrypted with AES-256-GCM at rest on the API server</span>
            </div>
            <span className={`status ${user?.githubConnected ? "success" : "running"}`}>
              <i /> {user?.githubConnected ? "Connected" : "Not Connected"}
            </span>
          </div>

          <form onSubmit={handleConnectGithub} className="modal-form">
            <label>
              <span>Personal Access Token (repo scope)</span>
              <input
                type="password"
                required
                minLength={20}
                placeholder="ghp_xxxxxxxxxxxxxxxxxxxx"
                value={token}
                onChange={(e) => setToken(e.target.value)}
              />
            </label>
            <div className="modal-actions">
              <button type="submit" className="primary-button" disabled={connecting}>
                <KeyRound size={15} /> {connecting ? "Connecting..." : "Connect GitHub Token"}
              </button>
            </div>
          </form>

          {repos.length > 0 && (
            <div style={{ marginTop: 18 }}>
              <strong className="muted-text">Accessible Repositories ({repos.length})</strong>
              <div className="repo-chip-list">
                {repos.slice(0, 12).map((r) => (
                  <span key={r.id} className="repo-chip">
                    <GitBranch size={12} /> {r.fullName}
                  </span>
                ))}
              </div>
            </div>
          )}
        </section>

        <section className="panel">
          <div className="panel-head">
            <div>
              <h3>Gemini AI Integration</h3>
              <span>Encrypted AES-256-GCM on API server — never exposed to sandboxed workers</span>
            </div>
            <span className={`status ${user?.aiKeyConfigured ? "success" : "running"}`}>
              <i /> {user?.aiKeyConfigured ? "Configured" : "Not Set"}
            </span>
          </div>

          <form onSubmit={handleSaveGeminiKey} className="modal-form">
            <label>
              <span>Google Gemini API Key</span>
              <input
                type="password"
                required
                minLength={10}
                placeholder="AIzaSy..."
                value={geminiKey}
                onChange={(e) => setGeminiKey(e.target.value)}
              />
            </label>
            <div className="modal-actions">
              <button type="submit" className="primary-button" disabled={savingAiKey}>
                <Sparkles size={15} /> {savingAiKey ? "Saving..." : "Save Gemini API Key"}
              </button>
            </div>
          </form>

          <div className="account-details" style={{ marginTop: 18 }}>
            <div>
              <span className="muted-text">Name</span>
              <strong>{user?.name}</strong>
            </div>
            <div>
              <span className="muted-text">Email</span>
              <strong>{user?.email}</strong>
            </div>
            <div>
              <span className="muted-text">Role</span>
              <strong>{user?.role}</strong>
            </div>
          </div>
        </section>
      </div>

      {user?.role === "admin" && limits && (
        <section className="panel" style={{ marginTop: 22 }}>
          <div className="panel-head">
            <div>
              <h3>Admin Safety & Platform Limits</h3>
              <span>Global kill switch immediately halts new runs and pauses active worker stages</span>
            </div>
            <button
              className={limits.killSwitch ? "primary-button" : "danger-button"}
              onClick={handleToggleKillSwitch}
            >
              {limits.killSwitch ? <CheckCircle2 size={15} /> : <ShieldAlert size={15} />}
              {limits.killSwitch ? "Resume Workers (Kill Switch ON)" : "Activate Global Kill Switch"}
            </button>
          </div>

          {limits.killSwitch && (
            <div className="drawer-banner error-banner" style={{ marginBottom: 16 }}>
              <AlertTriangle size={15} /> Global Kill Switch is active — all new and active runs are blocked.
            </div>
          )}

          {adminStats && (
            <div className="admin-stats-bar">
              <span>Users: {adminStats.users}</span>
              <span>Projects: {adminStats.projects}</span>
              <span>Tasks: {adminStats.tasks}</span>
              <span>Active Runs: {adminStats.activeRuns}</span>
              <span>Succeeded: {adminStats.succeededRuns ?? 0}</span>
              <span>Failed: {adminStats.failedRuns}</span>
              <span>Total Cost: {adminStats.totalCostPaise ?? 0} p</span>
              {adminStats.queueCounts && (
                <span>
                  Queue: {adminStats.queueCounts.waiting ?? 0} waiting / {adminStats.queueCounts.active ?? 0} active
                </span>
              )}
            </div>
          )}

          <form onSubmit={handleSaveLimits} className="form-grid-3" style={{ marginTop: 14 }}>
            <label>
              <span>Max Active Runs</span>
              <input
                type="number"
                min={1}
                value={limits.maxActiveRuns}
                onChange={(e) => setLimits({ ...limits, maxActiveRuns: e.target.value })}
              />
            </label>
            <label>
              <span>Max Projects / User</span>
              <input
                type="number"
                min={1}
                value={limits.maxProjectsPerUser}
                onChange={(e) => setLimits({ ...limits, maxProjectsPerUser: e.target.value })}
              />
            </label>
            <label>
              <span>Max Tasks / Project</span>
              <input
                type="number"
                min={1}
                value={limits.maxTasksPerProject}
                onChange={(e) => setLimits({ ...limits, maxTasksPerProject: e.target.value })}
              />
            </label>
            <div style={{ gridColumn: "1 / -1", display: "flex", justifyContent: "flex-end" }}>
              <button type="submit" className="primary-button" disabled={savingLimits}>
                {savingLimits ? "Saving..." : "Save Limits"}
              </button>
            </div>
          </form>

          {adminProjects.length > 0 && (
            <div style={{ marginTop: 22 }}>
              <h4 style={{ marginBottom: 10 }}>All Projects Health ({adminProjects.length})</h4>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Project</th>
                      <th>Owner</th>
                      <th>Tasks</th>
                      <th>Active Runs</th>
                      <th>Today Spend</th>
                      <th>Status</th>
                      <th>Control</th>
                    </tr>
                  </thead>
                  <tbody>
                    {adminProjects.map((p) => (
                      <tr key={p.id}>
                        <td>
                          <strong>{p.projectName}</strong>
                          <div className="muted-text" style={{ fontSize: 10 }}>
                            {p.repoOwner}/{p.repoName}
                          </div>
                        </td>
                        <td>{p.owner ? `${p.owner.name} (${p.owner.email})` : "—"}</td>
                        <td>{p.taskCount}</td>
                        <td>{p.activeRuns}</td>
                        <td>
                          {p.todayCostPaise} / {p.dailyBudgetPaise ?? 5000} p
                        </td>
                        <td>
                          <span className={`status ${p.isActive ? "success" : "failed"}`}>
                            <i /> {p.isActive ? "active" : "paused"}
                          </span>
                        </td>
                        <td>
                          <button
                            className="secondary-button small"
                            onClick={() => handleToggleAdminProject(p)}
                          >
                            {p.isActive ? "Pause" : "Resume"}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
