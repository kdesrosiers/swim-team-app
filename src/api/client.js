// src/api/client.js

// Support Vite (import.meta.env) and CRA (process.env.REACT_APP_*)
const viteEnv = typeof import.meta !== "undefined" ? import.meta.env : {};
export const API_BASE =
  (viteEnv && viteEnv.VITE_API_URL) ||
  process.env.REACT_APP_API_URL ||
  "http://localhost:5000";

export function authHeaders(extra = {}) {
  const headers = {
    "Content-Type": "application/json",
    ...extra,
  };

  // JWT is the only credential the API accepts
  const token = localStorage.getItem("token");
  if (token) {
    headers["Authorization"] = `Bearer ${token}`;
  }

  return headers;
}

/** Clear the stored session (shared by logout and expired-token handling). */
export function clearSession() {
  localStorage.removeItem("token");
  localStorage.removeItem("user");
}

async function handle(res) {
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    let body = null;
    try { body = JSON.parse(text); } catch { /* not JSON */ }

    // Session expired / account removed: back to login
    if (res.status === 401 && localStorage.getItem("token")) {
      clearSession();
      if (window.location.pathname !== "/login") window.location.assign("/login");
    }
    // Signed in but not on a team: go create one
    if (res.status === 403 && body?.error === "NO_TEAM" && window.location.pathname !== "/setup") {
      window.location.assign("/setup");
    }

    const message = body?.detail || body?.error || `${res.status} ${res.statusText} ${text}`.trim();
    const err = new Error(body?.details?.length ? `${message}: ${body.details.join("; ")}` : message);
    err.status = res.status;
    err.body = body;
    throw err;
  }
  return res.json();
}

export async function get(path) {
  const res = await fetch(`${API_BASE}${path}`, { headers: authHeaders() });
  return handle(res);
}
export async function post(path, body) {
  const res = await fetch(`${API_BASE}${path}`, {
    method: "POST",
    headers: authHeaders(),
    body: JSON.stringify(body),
  });
  return handle(res);
}
export async function put(path, body) {
  const res = await fetch(`${API_BASE}${path}`, {
    method: "PUT",
    headers: authHeaders(),
    body: JSON.stringify(body),
  });
  return handle(res);
}
export async function del(path) {
  const res = await fetch(`${API_BASE}${path}`, {
    method: "DELETE",
    headers: authHeaders(),
  });
  return handle(res);
}
