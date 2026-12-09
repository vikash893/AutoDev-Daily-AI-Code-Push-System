import { useState } from "react";
import { Code2, Lock, Mail, User } from "lucide-react";
import toast from "react-hot-toast";
import { useAuth } from "../context/AuthContext.jsx";
import { getApiErrorMessage } from "../services/api.js";

export default function AuthPage() {
  const { login, register } = useAuth();
  const [mode, setMode] = useState("login");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e) {
    e.preventDefault();
    if (mode === "register" && password.length < 12) {
      toast.error("Password must be at least 12 characters");
      return;
    }

    setSubmitting(true);
    try {
      if (mode === "login") {
        await login({ email: email.trim(), password });
        toast.success("Signed in");
      } else {
        await register({ name: name.trim(), email: email.trim(), password });
        toast.success("Account created");
      }
    } catch (err) {
      toast.error(getApiErrorMessage(err, "Authentication failed"));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="auth-shell">
      <div className="auth-card">
        <div className="auth-brand">
          <div className="brand-icon">
            <Code2 size={22} />
          </div>
          <div>
            <h1>AutoDev</h1>
            <span>Autonomous AI Development Platform</span>
          </div>
        </div>

        <div className="auth-tabs">
          <button
            type="button"
            className={mode === "login" ? "active" : ""}
            onClick={() => setMode("login")}
          >
            Sign In
          </button>
          <button
            type="button"
            className={mode === "register" ? "active" : ""}
            onClick={() => setMode("register")}
          >
            Create Account
          </button>
        </div>

        <form onSubmit={handleSubmit} className="auth-form">
          {mode === "register" && (
            <label className="field">
              <span>Full Name</span>
              <div className="input-with-icon">
                <User size={15} />
                <input
                  required
                  placeholder="Alex Rivera"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </div>
            </label>
          )}

          <label className="field">
            <span>Email Address</span>
            <div className="input-with-icon">
              <Mail size={15} />
              <input
                type="email"
                required
                placeholder="you@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </div>
          </label>

          <label className="field">
            <span>Password {mode === "register" && <small>(min 12 characters)</small>}</span>
            <div className="input-with-icon">
              <Lock size={15} />
              <input
                type="password"
                required
                minLength={mode === "register" ? 12 : 1}
                placeholder="••••••••••••"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </div>
          </label>

          <button type="submit" className="primary-button full-width" disabled={submitting}>
            {submitting
              ? "Please wait..."
              : mode === "login"
                ? "Sign In to Workspace"
                : "Create AutoDev Account"}
          </button>
        </form>
      </div>
    </div>
  );
}
