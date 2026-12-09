import {
  ArrowRight,
  CalendarClock,
  CheckCircle2,
  Code2,
  GitPullRequest,
  Lock,
  ShieldCheck,
  Sparkles,
  Terminal,
} from "lucide-react";

const PIPELINE_STEPS = [
  {
    icon: Sparkles,
    title: "1. Gemini Time-Bound Divider",
    desc: "Breaks a large milestone into ordered daily, interval, or time-window subtasks with dependency chains.",
  },
  {
    icon: CalendarClock,
    title: "2. Scheduled Task Picker",
    desc: "Evaluates timezone cron or per-task scheduledAt timestamps and enforces DAG dependencies + Redis locks.",
  },
  {
    icon: Terminal,
    title: "3. Isolated Sandbox Verification",
    desc: "Clones cleanly, builds token-budgeted context, applies validated patches, and runs lint/test/build checks.",
  },
  {
    icon: ShieldCheck,
    title: "4. Secret Scan & Redaction",
    desc: "Blocks private keys, tokens, .env writes, workflow edits, and symlink escapes before touching GitHub.",
  },
  {
    icon: GitPullRequest,
    title: "5. Scheduled Pull Request Delivery",
    desc: "Pushes feature branches (`autodev/T-001-...`), opens rich PRs in PR_ONLY mode, and tracks merges live.",
  },
  {
    icon: Lock,
    title: "6. Kill Switch & Retry Ceiling",
    desc: "Retries verification failures at most twice before flagging NEEDS_HUMAN and stopping safely.",
  },
];

export default function LandingPage({ onGetStarted, onSignIn }) {
  return (
    <div className="landing-shell">
      <header className="landing-nav">
        <div className="brand-inline">
          <div className="brand-icon">
            <Code2 size={20} />
          </div>
          <div>
            <strong>AutoDev</strong>
            <span className="muted-text" style={{ marginLeft: 8, fontSize: 11 }}>
              DAILY AI CODE PUSH SYSTEM
            </span>
          </div>
        </div>
        <div className="toolbar-actions">
          <button className="secondary-button" onClick={onSignIn}>
            Sign In
          </button>
          <button className="primary-button" onClick={onGetStarted}>
            Get Started <ArrowRight size={15} />
          </button>
        </div>
      </header>

      <section className="landing-hero">
        <span className="hero-badge">
          <Sparkles size={13} /> Powered by Gemini · Verified Before Push · PR-Only Safety
        </span>
        <h1>Set your schedule, repo &amp; milestone — AutoDev ships verified PRs on time.</h1>
        <p>
          Connect any GitHub repository, paste your encrypted Gemini API key, divide a main objective into
          time-bound subtasks, and let autonomous workers verify lint, tests, and builds before opening every PR.
        </p>
        <div className="hero-cta">
          <button className="primary-button" onClick={onGetStarted}>
            Create Workspace <ArrowRight size={15} />
          </button>
          <button className="secondary-button" onClick={onSignIn}>
            Sign In to Dashboard
          </button>
        </div>
      </section>

      <section className="landing-grid">
        {PIPELINE_STEPS.map((item) => {
          const Icon = item.icon;
          return (
            <div className="panel landing-card" key={item.title}>
              <div className="landing-card-icon">
                <Icon size={18} />
              </div>
              <h3>{item.title}</h3>
              <p>{item.desc}</p>
            </div>
          );
        })}
      </section>

      <section className="panel landing-guarantees">
        <div className="panel-head">
          <div>
            <h3>Safety &amp; Verification Guarantees</h3>
            <span>Built for autonomous software delivery without unchecked direct pushes</span>
          </div>
        </div>
        <div className="guarantee-list">
          <span>
            <CheckCircle2 size={14} /> PR_ONLY by default (zero direct pushes to main)
          </span>
          <span>
            <CheckCircle2 size={14} /> AES-256-GCM encrypted GitHub PAT &amp; Gemini API keys
          </span>
          <span>
            <CheckCircle2 size={14} /> Exact search-and-replace patch guardrails &amp; path traversal block
          </span>
          <span>
            <CheckCircle2 size={14} /> Real-time SSE logs, unified diff viewer &amp; instant kill switch
          </span>
        </div>
      </section>
    </div>
  );
}
