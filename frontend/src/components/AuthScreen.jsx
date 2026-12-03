import { useState } from "react";
import { AlertCircle, Eye, EyeOff, Lock, Mail, Radar, ShieldCheck, User, WifiOff } from "lucide-react";
import { loginUser, registerUser } from "../api";

const DEMO_EMAIL = "analyst@satquery.ai";
const DEMO_PASSWORD = "SatQueryDemo!2026";

export default function AuthScreen({ initialNotice = "", onAuthenticated }) {
  const [mode, setMode] = useState("login");
  const [name, setName] = useState("");
  const [email, setEmail] = useState(DEMO_EMAIL);
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState(initialNotice);

  function switchMode(nextMode) {
    setMode(nextMode);
    setError("");
    if (nextMode === "register" && email === DEMO_EMAIL) {
      setEmail("");
      setPassword("");
    }
  }

  function fillDemoCredentials() {
    setMode("login");
    setEmail(DEMO_EMAIL);
    setPassword(DEMO_PASSWORD);
    setError("");
  }

  async function handleSubmit(event) {
    event.preventDefault();
    setError("");
    setSubmitting(true);
    try {
      const response =
        mode === "login"
          ? await loginUser(email, password)
          : await registerUser(name, email, password);
      onAuthenticated({
        token: response.access_token,
        user: response.user,
        offline: false
      });
    } catch (err) {
      const message = err?.message || "Unable to sign in";
      if (message === "Failed to fetch") {
        setError("Cannot reach backend API. Wait ~30s if Render is waking up, or use Offline Demo Mode below.");
      } else {
        setError(message);
      }
    } finally {
      setSubmitting(false);
    }
  }

  function enterOfflineDemo() {
    onAuthenticated({
      token: "",
      offline: true,
      user: {
        id: 0,
        name: "Offline Demo Analyst",
        email: DEMO_EMAIL,
        role: "Local Fallback Session"
      }
    });
  }

  return (
    <div className="auth-viewport">
      <div className="auth-card">
        <div className="auth-brand-head">
          <div className="auth-logo-badge">
            <Radar size={24} className="brand-logo" />
          </div>
          <div>
            <h1 className="auth-title">SatQuery AI</h1>
            <p className="auth-subtitle">Orbital Intelligence &amp; Geospatial Triage Console</p>
          </div>
        </div>

        <div className="auth-mode-tabs" role="tablist" aria-label="Authentication mode">
          <button
            type="button"
            role="tab"
            aria-selected={mode === "login"}
            className={`auth-mode-tab ${mode === "login" ? "active" : ""}`}
            onClick={() => switchMode("login")}
          >
            Sign In
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "register"}
            className={`auth-mode-tab ${mode === "register" ? "active" : ""}`}
            onClick={() => switchMode("register")}
          >
            Create Account
          </button>
        </div>

        {error && (
          <div className="auth-error-banner" role="alert">
            <AlertCircle size={15} />
            <span>{error}</span>
          </div>
        )}

        <form className="auth-form" onSubmit={handleSubmit}>
          {mode === "register" && (
            <div className="form-group">
              <label htmlFor="auth-name" className="form-label">Analyst Name</label>
              <div className="auth-input-wrap">
                <User size={15} className="auth-input-icon" />
                <input
                  id="auth-name"
                  type="text"
                  className="form-input auth-input"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Priya Sharma"
                  minLength={2}
                  required
                  autoComplete="name"
                />
              </div>
            </div>
          )}

          <div className="form-group">
            <label htmlFor="auth-email" className="form-label">Work Email</label>
            <div className="auth-input-wrap">
              <Mail size={15} className="auth-input-icon" />
              <input
                id="auth-email"
                type="email"
                className="form-input auth-input"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="analyst@satquery.ai"
                required
                autoComplete="email"
              />
            </div>
          </div>

          <div className="form-group">
            <label htmlFor="auth-password" className="form-label">Password</label>
            <div className="auth-input-wrap">
              <Lock size={15} className="auth-input-icon" />
              <input
                id="auth-password"
                type={showPassword ? "text" : "password"}
                className="form-input auth-input auth-input-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={mode === "register" ? "At least 6 characters" : "Enter password"}
                minLength={mode === "register" ? 6 : 1}
                required
                autoComplete={mode === "login" ? "current-password" : "new-password"}
              />
              <button
                type="button"
                className="auth-eye-btn"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={showPassword ? "Hide password" : "Show password"}
              >
                {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
              </button>
            </div>
          </div>

          <button type="submit" className="btn btn-primary full-width" disabled={submitting}>
            <ShieldCheck size={15} />
            <span>
              {submitting
                ? mode === "login"
                  ? "Signing In..."
                  : "Creating Account..."
                : mode === "login"
                  ? "Sign In to Console"
                  : "Register & Open Console"}
            </span>
          </button>
        </form>

        <div className="auth-demo-box">
          <div className="auth-demo-meta">
            <strong>Demo Analyst Credentials</strong>
            <span>{DEMO_EMAIL} &bull; {DEMO_PASSWORD}</span>
          </div>
          <button type="button" className="btn btn-secondary-sm" onClick={fillDemoCredentials}>
            Fill Demo
          </button>
        </div>

        <button type="button" className="auth-offline-btn" onClick={enterOfflineDemo}>
          <WifiOff size={13} />
          <span>Continue in Offline Demo Mode (no backend required)</span>
        </button>
      </div>
    </div>
  );
}

