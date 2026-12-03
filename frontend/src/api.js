import { fallbackAnalysis, fallbackReport } from "./fallback";
import { loadAuth } from "./storage";

const API_BASE = (import.meta.env.VITE_API_BASE_URL || "").replace(/\/+$/, "");

export class AuthError extends Error {
  constructor(message = "Authentication required") {
    super(message);
    this.name = "AuthError";
  }
}

function authHeaders(explicitToken) {
  const token = explicitToken ?? loadAuth()?.token;
  return token ? { Authorization: `Bearer ${token}` } : {};
}

async function requestJson(path, { method = "GET", payload, token } = {}) {
  const response = await fetch(`${API_BASE}${path}`, {
    method,
    headers: {
      ...(payload !== undefined ? { "Content-Type": "application/json" } : {}),
      ...authHeaders(token)
    },
    ...(payload !== undefined ? { body: JSON.stringify(payload) } : {})
  });

  let data = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }

  if (response.status === 401) {
    throw new AuthError(data?.detail || "Session expired. Please sign in again.");
  }

  if (response.status === 404 && path.startsWith("/api/auth")) {
    throw new Error(
      "Auth endpoint not found (404). Make sure Render has redeployed the latest backend and VITE_API_BASE_URL on Vercel points to your Render URL."
    );
  }

  if (!response.ok) {
    throw new Error(data?.detail || `${path} failed with ${response.status}`);
  }

  return data;
}

export async function fetchAuthConfig() {
  return requestJson("/api/auth/config", { method: "GET", token: "" });
}

export async function loginUser(email, password) {
  return requestJson("/api/auth/login", {
    method: "POST",
    payload: { email, password },
    token: ""
  });
}

export async function registerUser(name, email, password) {
  return requestJson("/api/auth/register", {
    method: "POST",
    payload: { name, email, password },
    token: ""
  });
}

export async function googleSignIn(credential) {
  return requestJson("/api/auth/google", {
    method: "POST",
    payload: { credential },
    token: ""
  });
}

export async function fetchCurrentUser(token) {
  return requestJson("/api/auth/me", { method: "GET", token });
}

export async function analyze(query, radius_m) {
  try {
    return await requestJson("/api/analyze", { method: "POST", payload: { query, radius_m } });
  } catch (error) {
    if (error instanceof AuthError) throw error;
    return fallbackAnalysis(query, radius_m);
  }
}

export async function askChat(message, radius_m) {
  try {
    return await requestJson("/api/chat", { method: "POST", payload: { message, radius_m } });
  } catch (error) {
    if (error instanceof AuthError) throw error;
    const report = fallbackReport("offline fallback", radius_m);
    return {
      answer: `Backend offline. Fallback data shows ${report.key_metrics.inside_buffer} detections inside ${radius_m} m.`,
      sources: ["frontend fallback dataset"]
    };
  }
}

export async function getReport(query, radius_m) {
  try {
    return await requestJson("/api/report", { method: "POST", payload: { query, radius_m } });
  } catch (error) {
    if (error instanceof AuthError) throw error;
    return fallbackReport(query, radius_m);
  }
}
