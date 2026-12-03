import { useEffect, useRef, useState } from "react";
import { AlertCircle, Eye, EyeOff, Lock, Mail, Radar, ShieldCheck, User } from "lucide-react";
import { fetchAuthConfig, googleSignIn, loginUser, registerUser } from "../api";

const ENV_GOOGLE_CLIENT_ID = (import.meta.env.VITE_GOOGLE_CLIENT_ID || "").trim();

function loadGoogleIdentityScript() {
  if (typeof window === "undefined") return Promise.resolve(false);
  if (window.google?.accounts?.id) return Promise.resolve(true);

  return new Promise((resolve) => {
    const existing = document.querySelector('script[src="https://accounts.google.com/gsi/client"]');
    if (existing) {
      existing.addEventListener("load", () => resolve(Boolean(window.google?.accounts?.id)), { once: true });
      existing.addEventListener("error", () => resolve(false), { once: true });
      return;
    }
    const script = document.createElement("script");
    script.src = "https://accounts.google.com/gsi/client";
    script.async = true;
    script.defer = true;
    script.onload = () => resolve(Boolean(window.google?.accounts?.id));
    script.onerror = () => resolve(false);
    document.head.appendChild(script);
  });
}

export default function AuthScreen({ initialNotice = "", onAuthenticated }) {
  const [mode, setMode] = useState("login");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState(initialNotice);
  const [googleClientId, setGoogleClientId] = useState(ENV_GOOGLE_CLIENT_ID);
  const [googleReady, setGoogleReady] = useState(false);

  const googleButtonRef = useRef(null);
  const onAuthRef = useRef(onAuthenticated);
  onAuthRef.current = onAuthenticated;

  useEffect(() => {
    if (ENV_GOOGLE_CLIENT_ID) return;
    let cancelled = false;
    fetchAuthConfig()
      .then((cfg) => {
        if (!cancelled && cfg?.google_client_id) {
          setGoogleClientId(cfg.google_client_id);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!googleClientId || !googleButtonRef.current) return;
    let cancelled = false;

    loadGoogleIdentityScript().then((loaded) => {
      if (cancelled || !loaded || !googleButtonRef.current || !window.google?.accounts?.id) {
        return;
      }

      window.google.accounts.id.initialize({
        client_id: googleClientId,
        callback: async (response) => {
          if (!response?.credential) {
            setError("Google Sign-In did not return a credential.");
            return;
          }
          setError("");
          setSubmitting(true);
          try {
            const authRes = await googleSignIn(response.credential);
            onAuthRef.current({
              token: authRes.access_token,
              user: authRes.user
            });
          } catch (err) {
            setError(err?.message || "Google sign-in failed.");
          } finally {
            setSubmitting(false);
          }
        }
      });

      googleButtonRef.current.innerHTML = "";
      window.google.accounts.id.renderButton(googleButtonRef.current, {
        theme: "filled_black",
        size: "large",
        shape: "rectangular",
        text: "continue_with",
        width: 372
      });
      setGoogleReady(true);
    });

    return () => {
      cancelled = true;
    };
  }, [googleClientId]);

  function switchMode(nextMode) {
    setMode(nextMode);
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
        user: response.user
      });
    } catch (err) {
      const message = err?.message || "Unable to sign in";
      if (message === "Failed to fetch") {
        setError("Cannot reach backend API. Verify Render is running and VITE_API_BASE_URL is configured.");
      } else {
        setError(message);
      }
    } finally {
      setSubmitting(false);
    }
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

        <div className="auth-google-section">
          {googleClientId ? (
            <>
              <div ref={googleButtonRef} className="auth-google-slot" />
              {!googleReady && <p className="auth-google-hint">Loading Google Sign-In...</p>}
            </>
          ) : (
            <div className="auth-google-hint">
              Google SSO pending configuration: set <code>GOOGLE_CLIENT_ID</code> on Render and{" "}
              <code>VITE_GOOGLE_CLIENT_ID</code> on Vercel.
            </div>
          )}
        </div>

        <div className="auth-divider">
          <span>or continue with email</span>
        </div>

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
                placeholder="name@company.com"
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
      </div>
    </div>
  );
}
