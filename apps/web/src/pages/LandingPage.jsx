import { Link } from "react-router-dom";
import {
  BranchIcon,
  ClockIcon,
  GitHubIcon,
  ShieldIcon,
  SparkleIcon,
} from "../components/common/Icons.jsx";
import { useAuth } from "../context/AuthContext.jsx";

export default function LandingPage() {
  const { user, theme, toggleTheme } = useAuth();

  return (
    <div style={{ minHeight: "100vh" }}>
      <header style={{ borderBottom: "1px solid var(--border)" }}>
        <div className="landing-nav">
          <div className="row" style={{ fontWeight: 600, fontSize: 15 }}>
            <span className="brand-mark">A</span>
            <span>AutoDev</span>
          </div>

          <div className="row" style={{ gap: "0.75rem" }}>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={toggleTheme}
            >
              {theme === "dark" ? "Light" : "Dark"}
            </button>
            {user ? (
              <Link to="/dashboard" className="btn btn-primary">
                Open Workspace
              </Link>
            ) : (
              <>
                <Link to="/login" className="btn btn-ghost">
                  Sign in
                </Link>
                <Link to="/register" className="btn btn-primary">
                  Get Started
                </Link>
              </>
            )}
          </div>
        </div>
      </header>

      <section className="hero-section">
        <span className="badge badge-info">
          <SparkleIcon size={12} />
          <span>Autonomous AI Software Engineer for GitHub</span>
        </span>
        <h1 className="hero-title">
          Assign coding tasks in plain English. Review verified pull requests.
        </h1>
        <p className="hero-sub">
          Connect your GitHub repositories, describe features or multi-day
          roadmaps, and let Gemini implement, independently review, sandbox-test,
          and prepare clean diffs—while you stay in full control of every push.
        </p>

        <div
          className="row"
          style={{ justifyContent: "center", gap: "0.75rem", flexWrap: "wrap" }}
        >
          <Link
            to={user ? "/workspace" : "/register"}
            className="btn btn-primary btn-lg"
          >
            <GitHubIcon size={16} />
            <span>Start Building with GitHub</span>
          </Link>
          <Link
            to={user ? "/dashboard" : "/login"}
            className="btn btn-secondary btn-lg"
          >
            Sign in to Workspace
          </Link>
        </div>

        {/* Clean Minimal Live Pipeline Preview */}
        <div
          className="panel"
          style={{
            marginTop: "3rem",
            textAlign: "left",
            maxWidth: 880,
            marginInline: "auto",
            overflow: "hidden",
          }}
        >
          <div
            className="panel-header"
            style={{ background: "var(--bg-elevated)" }}
          >
            <div className="row mono" style={{ fontSize: 12 }}>
              <BranchIcon size={14} />
              <span>acme/commerce-api</span>
              <span style={{ color: "var(--text-muted)" }}>→</span>
              <span style={{ color: "var(--accent)" }}>
                autodev/jwt-session-refresh-9f4c12
              </span>
            </div>
            <span className="badge badge-success">
              Review Score 97/100 · Sandbox Passed
            </span>
          </div>
          <div className="panel-body stack" style={{ gap: "0.75rem" }}>
            <div
              style={{
                fontSize: 12.5,
                color: "var(--text-secondary)",
                paddingBottom: "0.5rem",
                borderBottom: "1px solid var(--border)",
              }}
            >
              <strong>Prompt:</strong> &ldquo;Add secure password recovery
              endpoints with SHA-256 token hashing, 30-minute expiration, and
              rate limiting.&rdquo;
            </div>
            <div className="diff-lines mono" style={{ padding: 0 }}>
              <div className="diff-line diff-line-hunk">
                @@ -42,4 +42,14 @@ export async function requestPasswordReset(email)
              </div>
              <div className="diff-line">
                {"  const rawToken = randomBytes(32).toString('hex');"}
              </div>
              <div className="diff-line diff-line-add">
                {"+ user.passwordResetTokenHash = sha256Hex(rawToken);"}
              </div>
              <div className="diff-line diff-line-add">
                {"+ user.passwordResetExpiresAt = new Date(Date.now() + 30 * 60 * 1000);"}
              </div>
              <div className="diff-line diff-line-add">
                {"+ await user.save();"}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* How It Works */}
      <section
        style={{
          maxWidth: 1120,
          margin: "0 auto",
          padding: "2.5rem 1.5rem",
          borderTop: "1px solid var(--border)",
        }}
      >
        <div style={{ marginBottom: "1.5rem" }}>
          <h2 style={{ fontSize: 22 }}>How it works</h2>
          <p style={{ color: "var(--text-secondary)", marginTop: 4 }}>
            An end-to-end 8-step autonomous engineering loop with human approval
            before code touches your branches.
          </p>
        </div>

        <div className="feature-grid">
          <div className="panel panel-body stack" style={{ gap: "0.5rem" }}>
            <span className="badge" style={{ width: "fit-content" }}>
              Step 01
            </span>
            <h3 style={{ fontSize: 15 }}>Connect GitHub & Select Repos</h3>
            <p style={{ color: "var(--text-secondary)", fontSize: 13 }}>
              Authorize via GitHub OAuth or Access Token. Select one or multiple
              repositories simultaneously with isolated branch contexts.
            </p>
          </div>

          <div className="panel panel-body stack" style={{ gap: "0.5rem" }}>
            <span className="badge" style={{ width: "fit-content" }}>
              Step 02
            </span>
            <h3 style={{ fontSize: 15 }}>Gemini Analyzes & Implements</h3>
            <p style={{ color: "var(--text-secondary)", fontSize: 13 }}>
              Gemini inspects your existing folder structure, dependencies, and
              conventions first—creating a clear plan before modifying files.
            </p>
          </div>

          <div className="panel panel-body stack" style={{ gap: "0.5rem" }}>
            <span className="badge" style={{ width: "fit-content" }}>
              Step 03
            </span>
            <h3 style={{ fontSize: 15 }}>Independent Review & Sandbox Test</h3>
            <p style={{ color: "var(--text-secondary)", fontSize: 13 }}>
              A separate AI reviewer audits security, logic, and style while
              isolated verification checks syntax and secrets—auto-fixing issues.
            </p>
          </div>

          <div className="panel panel-body stack" style={{ gap: "0.5rem" }}>
            <span className="badge" style={{ width: "fit-content" }}>
              Step 04
            </span>
            <h3 style={{ fontSize: 15 }}>Inspect Diff & Approve Delivery</h3>
            <p style={{ color: "var(--text-secondary)", fontSize: 13 }}>
              Review the unified diff and ship a Draft Pull Request or task
              branch with one click. Protected main branches stay guarded.
            </p>
          </div>
        </div>
      </section>

      {/* Key Capabilities */}
      <section
        style={{
          maxWidth: 1120,
          margin: "0 auto",
          padding: "2.5rem 1.5rem 4rem",
          borderTop: "1px solid var(--border)",
        }}
      >
        <div className="feature-grid">
          <div className="panel panel-body stack" style={{ gap: "0.5rem" }}>
            <ClockIcon size={18} />
            <h3 style={{ fontSize: 15 }}>Persistent Multi-Day Scheduler</h3>
            <p style={{ color: "var(--text-secondary)", fontSize: 13 }}>
              Schedule recurring tasks every 30 minutes or multi-day feature
              roadmaps (Day 1 Auth, Day 2 APIs, Day 3 Cart) backed by a
              persistent server job queue.
            </p>
          </div>

          <div className="panel panel-body stack" style={{ gap: "0.5rem" }}>
            <BranchIcon size={18} />
            <h3 style={{ fontSize: 15 }}>Multi-Repository Orchestration</h3>
            <p style={{ color: "var(--text-secondary)", fontSize: 13 }}>
              Coordinate full-stack changes across frontend and backend repos
              with strictly isolated file trees, reviews, diffs, and PRs.
            </p>
          </div>

          <div className="panel panel-body stack" style={{ gap: "0.5rem" }}>
            <ShieldIcon size={18} />
            <h3 style={{ fontSize: 15 }}>Zero-Trust Credential Security</h3>
            <p style={{ color: "var(--text-secondary)", fontSize: 13 }}>
              AES-256-GCM encrypted tokens at rest, backend-only Gemini calls,
              automated secret leak scanning, and non-destructive Git tree
              commits.
            </p>
          </div>
        </div>
      </section>
    </div>
  );
}