import { useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { GitHubIcon, GoogleIcon } from "../components/common/Icons.jsx";
import { useAuth, useToast } from "../context/AuthContext.jsx";
import { authApi, extractErrorMessage } from "../services/api.js";

export default function AuthPage({ mode = "login" }) {
  const { login, register, completeTokenSession, user } = useAuth();
  const { notify } = useToast();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState(searchParams.get("error") || "");
  const [recoveryResult, setRecoveryResult] = useState(null);

  useEffect(() => {
    if (mode === "callback") {
      const token = searchParams.get("token");
      const redirect = searchParams.get("redirect") || "/dashboard";
      const err = searchParams.get("error");
      if (err) {
        navigate(`/login?error=${encodeURIComponent(err)}`, { replace: true });
        return;
      }
      if (token) {
        completeTokenSession(token).then(() => {
          notify("Signed in successfully", "success");
          navigate(redirect, { replace: true });
        });
      } else {
        navigate("/login", { replace: true });
      }
    }
  }, [mode, searchParams, completeTokenSession, navigate, notify]);

  useEffect(() => {
    if (user && (mode === "login" || mode === "register")) {
      navigate("/dashboard", { replace: true });
    }
  }, [user, mode, navigate]);

  if (mode === "callback") {
    return (
      <div className="auth-page">
        <div className="auth-card" style={{ textAlign: "center" }}>
          Completing secure authentication...
        </div>
      </div>
    );
  }

  const handleOAuth = async (provider) => {
    setError("");
    try {
      const data = await authApi.getOAuthStartUrl(provider, "login", "/dashboard");
      window.location.href = data.url;
    } catch (err) {
      setError(extractErrorMessage(err));
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError("");
    setSubmitting(true);

    try {
      if (mode === "login") {
        await login({ email, password });
        notify("Welcome back to AutoDev", "success");
        navigate("/dashboard");
      } else if (mode === "register") {
        await register({ name, email, password });
        notify("Account created! Connect GitHub to begin.", "success");
        navigate("/dashboard");
      } else if (mode === "forgot") {
        const res = await authApi.forgotPassword({ email });
        setRecoveryResult(res);
      } else if (mode === "reset") {
        const token = searchParams.get("token") || "";
        const res = await authApi.resetPassword({ token, password });
        await completeTokenSession(res.token);
        notify("Password updated successfully", "success");
        navigate("/dashboard");
      }
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="auth-page">
      <Link to="/" className="brand-row" style={{ marginBottom: "1rem" }}>
        <span className="brand-mark">A</span>
        <span>AutoDev</span>
      </Link>

      <div className="auth-card">
        <h2 style={{ fontSize: 18, marginBottom: 4 }}>
          {mode === "login" && "Sign in to AutoDev"}
          {mode === "register" && "Create your developer account"}
          {mode === "forgot" && "Recover your password"}
          {mode === "reset" && "Choose a new password"}
        </h2>
        <p style={{ color: "var(--text-secondary)", fontSize: 13, marginBottom: "1.25rem" }}>
          {mode === "login" && "Connect repositories and orchestrate autonomous tasks."}
          {mode === "register" && "Start shipping verified GitHub pull requests with Gemini."}
          {mode === "forgot" && "Enter your account email to generate a recovery link."}
          {mode === "reset" && "Set a strong password of at least 8 characters."}
        </p>

        {error && (
          <div
            style={{
              padding: "0.65rem 0.8rem",
              borderRadius: 6,
              background: "var(--danger-soft)",
              border: "1px solid rgba(239,68,68,0.3)",
              color: "var(--danger)",
              fontSize: 12.5,
              marginBottom: "1rem",
            }}
          >
            {error}
          </div>
        )}

        {(mode === "login" || mode === "register") && (
          <>
            <div className="stack" style={{ gap: "0.55rem" }}>
              <button
                type="button"
                className="btn btn-secondary btn-lg"
                style={{ width: "100%" }}
                onClick={() => handleOAuth("github")}
              >
                <GitHubIcon size={16} />
                <span>Continue with GitHub</span>
              </button>

              <button
                type="button"
                className="btn btn-secondary btn-lg"
                style={{ width: "100%" }}
                onClick={() => handleOAuth("google")}
              >
                <GoogleIcon size={16} />
                <span>Continue with Google</span>
              </button>
            </div>

            <div className="divider-text">OR CONTINUE WITH EMAIL</div>
          </>
        )}

        {recoveryResult ? (
          <div className="stack">
            <div
              style={{
                padding: "0.75rem",
                borderRadius: 6,
                background: "var(--success-soft)",
                color: "var(--success)",
                fontSize: 12.5,
              }}
            >
              {recoveryResult.message}
            </div>
            {recoveryResult.devResetUrl && (
              <div className="field">
                <span className="field-label">Development Recovery Link:</span>
                <Link
                  to={`/reset-password?token=${recoveryResult.devToken}`}
                  className="btn btn-accent"
                >
                  Open Password Reset Form
                </Link>
              </div>
            )}
            <Link to="/login" className="btn btn-secondary">
              Back to Sign in
            </Link>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="stack">
            {mode === "register" && (
              <div className="field">
                <label className="field-label">Full Name</label>
                <input
                  type="text"
                  className="input"
                  placeholder="Ada Lovelace"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                />
              </div>
            )}

            {mode !== "reset" && (
              <div className="field">
                <label className="field-label">Email Address</label>
                <input
                  type="email"
                  className="input"
                  placeholder="you@company.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                />
              </div>
            )}

            {mode !== "forgot" && (
              <div className="field">
                <div className="row-between">
                  <label className="field-label">
                    {mode === "reset" ? "New Password" : "Password"}
                  </label>
                  {mode === "login" && (
                    <Link
                      to="/forgot-password"
                      style={{ fontSize: 12, color: "var(--accent)" }}
                    >
                      Forgot password?
                    </Link>
                  )}
                </div>
                <input
                  type="password"
                  className="input"
                  placeholder="Minimum 8 characters"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  minLength={8}
                  required
                />
              </div>
            )}

            <button
              type="submit"
              className="btn btn-primary btn-lg"
              style={{ width: "100%" }}
              disabled={submitting}
            >
              {submitting
                ? "Please wait..."
                : mode === "login"
                  ? "Sign in"
                  : mode === "register"
                    ? "Create Account"
                    : mode === "forgot"
                      ? "Send Recovery Link"
                      : "Update Password"}
            </button>
          </form>
        )}

        <div
          style={{
            marginTop: "1.25rem",
            textAlign: "center",
            fontSize: 12.5,
            color: "var(--text-secondary)",
          }}
        >
          {mode === "login" ? (
            <>
              New to AutoDev?{" "}
              <Link to="/register" style={{ color: "var(--text-primary)", fontWeight: 500 }}>
                Create an account
              </Link>
            </>
          ) : (
            <>
              Already have an account?{" "}
              <Link to="/login" style={{ color: "var(--text-primary)", fontWeight: 500 }}>
                Sign in
              </Link>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
