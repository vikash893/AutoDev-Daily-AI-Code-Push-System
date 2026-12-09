import { useState } from "react";
import {
  GitHubIcon,
  GoogleIcon,
  ShieldIcon,
  SparkleIcon,
} from "../components/common/Icons.jsx";
import ConnectGitHubModal from "../components/github/ConnectGitHubModal.jsx";
import { useAuth, useToast } from "../context/AuthContext.jsx";
import {
  authApi,
  extractErrorMessage,
  githubApi,
  settingsApi,
} from "../services/api.js";

export default function SettingsPage() {
  const { user, setUser, refreshUser } = useAuth();
  const { notify } = useToast();

  const [tab, setTab] = useState("integrations");
  const [connectModalOpen, setConnectModalOpen] = useState(false);

  // Profile
  const [name, setName] = useState(user?.name || "");
  const [avatarUrl, setAvatarUrl] = useState(user?.avatarUrl || "");
  const [savingProfile, setSavingProfile] = useState(false);

  // Gemini
  const [geminiApiKey, setGeminiApiKey] = useState("");
  const [savingGemini, setSavingGemini] = useState(false);
  const [testingGemini, setTestingGemini] = useState(false);

  // Preferences & Security
  const [notifs, setNotifs] = useState(
    user?.notificationPreferences || {
      taskCompleted: true,
      taskFailed: true,
      reviewReady: true,
      scheduleTriggered: true,
      deliverySucceeded: true,
    },
  );
  const [security, setSecurity] = useState(
    user?.securitySettings || {
      requireApprovalBeforePush: true,
      allowDirectMainPush: false,
      defaultExecutionMode: "autonomous",
      maxAgentRetries: 2,
    },
  );
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [savingSecurity, setSavingSecurity] = useState(false);

  const handleSaveProfile = async (e) => {
    e.preventDefault();
    setSavingProfile(true);
    try {
      const res = await settingsApi.updateProfile({ name, avatarUrl });
      setUser(res.user);
      notify("Profile updated", "success");
    } catch (err) {
      notify(extractErrorMessage(err), "error");
    } finally {
      setSavingProfile(false);
    }
  };

  const handleSaveGemini = async (e) => {
    e.preventDefault();
    if (!geminiApiKey.trim()) {
      notify("Enter a Gemini API key to save", "error");
      return;
    }
    setSavingGemini(true);
    try {
      const res = await settingsApi.updateGemini({
        apiKey: geminiApiKey.trim(),
      });
      setUser(res.user);
      setGeminiApiKey("");
      notify("Gemini API key encrypted and saved", "success");
    } catch (err) {
      notify(extractErrorMessage(err), "error");
    } finally {
      setSavingGemini(false);
    }
  };

  const handleClearGeminiKey = async () => {
    try {
      const res = await settingsApi.updateGemini({ clearKey: true });
      setUser(res.user);
      notify("Personal Gemini API key removed", "info");
    } catch (err) {
      notify(extractErrorMessage(err), "error");
    }
  };

  const handleTestGemini = async () => {
    setTestingGemini(true);
    try {
      const res = await settingsApi.testGemini({
        apiKey: geminiApiKey.trim() || undefined,
      });
      if (res.valid) {
        notify(
          `Gemini API key verified and ready (${res.latencyMs}ms)`,
          "success",
        );
      } else {
        notify(res.message || "Gemini key is not configured", "error");
      }
    } catch (err) {
      notify(extractErrorMessage(err), "error");
    } finally {
      setTestingGemini(false);
    }
  };

  const handleDisconnectGitHub = async () => {
    try {
      await githubApi.disconnect();
      await refreshUser();
      notify("GitHub integration disconnected", "info");
    } catch (err) {
      notify(extractErrorMessage(err), "error");
    }
  };

  const handleLinkOAuth = async (provider) => {
    try {
      const data = await authApi.getOAuthStartUrl(provider, "link", "/settings");
      window.location.href = data.url;
    } catch (err) {
      notify(extractErrorMessage(err), "error");
    }
  };

  const handleSavePreferences = async () => {
    setSavingSecurity(true);
    try {
      const res = await settingsApi.updatePreferences({
        notificationPreferences: notifs,
        securitySettings: security,
      });
      setUser(res.user);
      notify("Preferences saved", "success");
    } catch (err) {
      notify(extractErrorMessage(err), "error");
    } finally {
      setSavingSecurity(false);
    }
  };

  const handleChangePassword = async (e) => {
    e.preventDefault();
    try {
      const res = await authApi.changePassword({
        currentPassword,
        newPassword,
      });
      setUser(res.user);
      setCurrentPassword("");
      setNewPassword("");
      notify("Account password updated", "success");
    } catch (err) {
      notify(extractErrorMessage(err), "error");
    }
  };

  const ghConn = user?.githubConnection;

  return (
    <div style={{ maxWidth: 880, margin: "0 auto" }}>
      <div className="page-header">
        <div>
          <h1 className="page-title">Settings</h1>
          <p className="page-subtitle">
            Manage connected accounts, GitHub authorization, encrypted Gemini
            API keys, notifications, and safety controls.
          </p>
        </div>
      </div>

      <div className="tabs-bar">
        <button
          type="button"
          className={`tab-btn ${tab === "integrations" ? "active" : ""}`}
          onClick={() => setTab("integrations")}
        >
          GitHub & Gemini AI
        </button>
        <button
          type="button"
          className={`tab-btn ${tab === "profile" ? "active" : ""}`}
          onClick={() => setTab("profile")}
        >
          Profile & Connected Accounts
        </button>
        <button
          type="button"
          className={`tab-btn ${tab === "notifications" ? "active" : ""}`}
          onClick={() => setTab("notifications")}
        >
          Notifications
        </button>
        <button
          type="button"
          className={`tab-btn ${tab === "security" ? "active" : ""}`}
          onClick={() => setTab("security")}
        >
          Security & Guardrails
        </button>
      </div>

      {tab === "integrations" && (
        <div className="stack">
          {/* GitHub Connection */}
          <div className="panel">
            <div className="panel-header">
              <div className="row">
                <GitHubIcon size={16} />
                <span style={{ fontWeight: 600, fontSize: 14 }}>
                  GitHub Integration
                </span>
              </div>
              <span
                className={
                  ghConn?.status === "connected"
                    ? "badge badge-success"
                    : "badge badge-warning"
                }
              >
                {ghConn?.status === "connected" ? "Connected" : "Not Connected"}
              </span>
            </div>

            <div className="panel-body stack">
              {ghConn?.status === "connected" ? (
                <div className="row-between" style={{ flexWrap: "wrap" }}>
                  <div>
                    <div style={{ fontWeight: 600 }}>
                      @{ghConn.username}{" "}
                      {ghConn.displayName ? `(${ghConn.displayName})` : ""}
                    </div>
                    <div
                      style={{
                        fontSize: 12,
                        color: "var(--text-secondary)",
                        marginTop: 2,
                      }}
                    >
                      Method: {ghConn.authMethod?.toUpperCase()} · Token:{" "}
                      <code className="mono">{ghConn.tokenHint}</code> · Scopes:{" "}
                      {(ghConn.scopes || []).join(", ") || "repo"}
                    </div>
                  </div>
                  <div className="row">
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => setConnectModalOpen(true)}
                    >
                      Update Token
                    </button>
                    <button
                      type="button"
                      className="btn btn-danger btn-sm"
                      onClick={handleDisconnectGitHub}
                    >
                      Disconnect
                    </button>
                  </div>
                </div>
              ) : (
                <div className="row-between" style={{ flexWrap: "wrap" }}>
                  <p style={{ color: "var(--text-secondary)", fontSize: 13 }}>
                    Connect GitHub via OAuth or a Personal Access Token to allow
                    repository syncing, file context reading, and Pull Request
                    creation.
                  </p>
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => setConnectModalOpen(true)}
                  >
                    Connect GitHub
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Gemini AI Configuration */}
          <div className="panel">
            <div className="panel-header">
              <div className="row">
                <SparkleIcon size={16} />
                <span style={{ fontWeight: 600, fontSize: 14 }}>
                  Gemini AI Configuration
                </span>
              </div>
              <span
                className={
                  user?.gemini?.hasPersonalKey ||
                  user?.gemini?.serverKeyConfigured
                    ? "badge badge-success"
                    : "badge badge-warning"
                }
              >
                {user?.gemini?.hasPersonalKey
                  ? `Personal Key (${user.gemini.keyHint})`
                  : user?.gemini?.serverKeyConfigured
                    ? "Server Key Active"
                    : "Key Required"}
              </span>
            </div>

            <form onSubmit={handleSaveGemini} className="panel-body stack">
              <p style={{ color: "var(--text-secondary)", fontSize: 13 }}>
                Paste any Gemini API key below—AutoDev automatically detects and
                uses compatible Gemini models available for your key. All keys
                are encrypted at rest with AES-256-GCM and executed strictly on
                the backend AI service.
              </p>

              <div className="field">
                <label className="field-label">
                  Gemini API Key (Optional if server key is configured)
                </label>
                <input
                  type="password"
                  className="input mono"
                  placeholder={
                    user?.gemini?.hasPersonalKey
                      ? `Stored: ${user.gemini.keyHint} (enter a new key to replace)`
                      : "AIzaSy..."
                  }
                  value={geminiApiKey}
                  onChange={(e) => setGeminiApiKey(e.target.value)}
                />
              </div>

              <div
                className="row"
                style={{ justifyContent: "flex-end", flexWrap: "wrap" }}
              >
                {user?.gemini?.hasPersonalKey && (
                  <button
                    type="button"
                    className="btn btn-danger btn-sm"
                    onClick={handleClearGeminiKey}
                  >
                    Remove Personal Key
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={handleTestGemini}
                  disabled={testingGemini}
                >
                  {testingGemini ? "Testing..." : "Test Gemini Connection"}
                </button>
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={savingGemini}
                >
                  {savingGemini ? "Saving..." : "Save AI Configuration"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {tab === "profile" && (
        <div className="stack">
          <div className="panel">
            <div className="panel-header">
              <span style={{ fontWeight: 600, fontSize: 14 }}>
                Developer Profile
              </span>
            </div>
            <form onSubmit={handleSaveProfile} className="panel-body stack">
              <div className="grid-2">
                <div className="field">
                  <label className="field-label">Full Name</label>
                  <input
                    type="text"
                    className="input"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    required
                  />
                </div>
                <div className="field">
                  <label className="field-label">Email Address</label>
                  <input
                    type="email"
                    className="input"
                    value={user?.email || ""}
                    disabled
                  />
                </div>
              </div>

              <div className="field">
                <label className="field-label">Avatar URL (Optional)</label>
                <input
                  type="url"
                  className="input"
                  placeholder="https://avatars.githubusercontent.com/..."
                  value={avatarUrl}
                  onChange={(e) => setAvatarUrl(e.target.value)}
                />
              </div>

              <div className="row" style={{ justifyContent: "flex-end" }}>
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={savingProfile}
                >
                  {savingProfile ? "Saving..." : "Update Profile"}
                </button>
              </div>
            </form>
          </div>

          <div className="panel">
            <div className="panel-header">
              <span style={{ fontWeight: 600, fontSize: 14 }}>
                Connected Authentication Accounts
              </span>
            </div>
            <div className="panel-body stack">
              {(user?.connectedAccounts || []).map((acc) => (
                <div
                  key={acc.id}
                  className="row-between panel"
                  style={{
                    padding: "0.7rem 0.95rem",
                    background: "var(--bg-canvas)",
                  }}
                >
                  <div className="row">
                    <span className="badge" style={{ textTransform: "uppercase" }}>
                      {acc.provider}
                    </span>
                    <span style={{ fontSize: 13 }}>
                      {acc.username ? `@${acc.username}` : acc.email}
                    </span>
                  </div>
                  <span className="badge badge-success">Linked</span>
                </div>
              ))}

              <div className="row" style={{ flexWrap: "wrap", paddingTop: 4 }}>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => handleLinkOAuth("github")}
                >
                  <GitHubIcon size={13} />
                  <span>Link GitHub OAuth</span>
                </button>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => handleLinkOAuth("google")}
                >
                  <GoogleIcon size={13} />
                  <span>Link Google OAuth</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {tab === "notifications" && (
        <div className="panel">
          <div className="panel-header">
            <span style={{ fontWeight: 600, fontSize: 14 }}>
              In-App Notification Preferences
            </span>
          </div>
          <div className="panel-body stack">
            {[
              ["reviewReady", "Changes verified and ready for review/approval"],
              ["deliverySucceeded", "Approved changes delivered to GitHub"],
              ["taskFailed", "Task execution or verification failures"],
              ["scheduleTriggered", "Scheduled task execution started"],
              ["taskCompleted", "Task marked completed"],
            ].map(([key, label]) => (
              <label
                key={key}
                className="row-between"
                style={{
                  padding: "0.55rem 0",
                  borderBottom: "1px solid var(--border)",
                  cursor: "pointer",
                }}
              >
                <span style={{ fontSize: 13 }}>{label}</span>
                <input
                  type="checkbox"
                  checked={Boolean(notifs[key])}
                  onChange={(e) =>
                    setNotifs((prev) => ({ ...prev, [key]: e.target.checked }))
                  }
                />
              </label>
            ))}

            <div className="row" style={{ justifyContent: "flex-end" }}>
              <button
                type="button"
                className="btn btn-primary"
                onClick={handleSavePreferences}
                disabled={savingSecurity}
              >
                Save Notification Settings
              </button>
            </div>
          </div>
        </div>
      )}

      {tab === "security" && (
        <div className="stack">
          <div className="panel">
            <div className="panel-header">
              <div className="row">
                <ShieldIcon size={16} />
                <span style={{ fontWeight: 600, fontSize: 14 }}>
                  Autonomous Agent Guardrails
                </span>
              </div>
            </div>

            <div className="panel-body stack">
              <label className="row-between" style={{ cursor: "pointer" }}>
                <div>
                  <div style={{ fontWeight: 500, fontSize: 13 }}>
                    Require explicit human approval before GitHub delivery
                  </div>
                  <div style={{ fontSize: 12, color: "var(--text-muted)" }}>
                    Ensures neither manual nor scheduled tasks push code
                    silently.
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={Boolean(security.requireApprovalBeforePush)}
                  onChange={(e) =>
                    setSecurity((prev) => ({
                      ...prev,
                      requireApprovalBeforePush: e.target.checked,
                    }))
                  }
                />
              </label>

              <div className="grid-2">
                <div className="field">
                  <label className="field-label">Default Execution Mode</label>
                  <select
                    className="select"
                    value={security.defaultExecutionMode}
                    onChange={(e) =>
                      setSecurity((prev) => ({
                        ...prev,
                        defaultExecutionMode: e.target.value,
                      }))
                    }
                  >
                    <option value="autonomous">Autonomous</option>
                    <option value="review_before_push">
                      Strict Review Gate
                    </option>
                    <option value="plan_only">Plan Only</option>
                  </select>
                </div>

                <div className="field">
                  <label className="field-label">
                    Default Auto-Fix Retry Limit
                  </label>
                  <select
                    className="select"
                    value={security.maxAgentRetries}
                    onChange={(e) =>
                      setSecurity((prev) => ({
                        ...prev,
                        maxAgentRetries: Number(e.target.value),
                      }))
                    }
                  >
                    <option value={0}>0 Retries</option>
                    <option value={1}>1 Retry</option>
                    <option value={2}>2 Retries (Recommended)</option>
                    <option value={3}>3 Retries</option>
                  </select>
                </div>
              </div>

              <div className="row" style={{ justifyContent: "flex-end" }}>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={handleSavePreferences}
                  disabled={savingSecurity}
                >
                  Save Security Guardrails
                </button>
              </div>
            </div>
          </div>

          <div className="panel">
            <div className="panel-header">
              <span style={{ fontWeight: 600, fontSize: 14 }}>
                {user?.hasPassword ? "Change Password" : "Set Account Password"}
              </span>
            </div>
            <form onSubmit={handleChangePassword} className="panel-body stack">
              <div className="grid-2">
                {user?.hasPassword && (
                  <div className="field">
                    <label className="field-label">Current Password</label>
                    <input
                      type="password"
                      className="input"
                      value={currentPassword}
                      onChange={(e) => setCurrentPassword(e.target.value)}
                      required
                    />
                  </div>
                )}
                <div className="field">
                  <label className="field-label">
                    New Password (min 8 chars)
                  </label>
                  <input
                    type="password"
                    className="input"
                    minLength={8}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    required
                  />
                </div>
              </div>
              <div className="row" style={{ justifyContent: "flex-end" }}>
                <button type="submit" className="btn btn-secondary">
                  Update Password
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConnectGitHubModal
        open={connectModalOpen}
        onClose={() => setConnectModalOpen(false)}
      />
    </div>
  );
}