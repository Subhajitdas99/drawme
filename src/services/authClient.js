// Frontend HTTP client for auth and credit APIs.
// Calls local /api/auth/* and /api/credits/* routes (proxied to Express backend in dev).
// Uses cookies for session (HttpOnly) and XSRF-TOKEN for CSRF protection.

const BASE = "/api";

const REQUEST_TIMEOUT_MS = 30000;

function getXsrfToken() {
  if (typeof document === "undefined") return null;
  const match = document.cookie.match(/(?:^|; )XSRF-TOKEN=([^;]*)/);
  return match ? decodeURIComponent(match[1]) : null;
}

function getHeaders(xsrf = false) {
  const headers = {};
  if (xsrf) {
    const token = getXsrfToken();
    if (token) headers["X-XSRF-TOKEN"] = token;
  }
  return headers;
}

async function handleResponse(res) {
  if (res.status === 401) {
    const err = new Error("Authentication required.");
    err.status = 401;
    throw err;
  }
  if (res.status === 409) {
    const err = new Error("Conflict.");
    err.status = 409;
    throw err;
  }
  if (!res.ok) {
    let msg = `Request failed (${res.status}).`;
    const ct = res.headers.get("content-type") || "";
    if (ct.includes("application/json")) {
      try {
        const body = await res.json();
        msg = body.error || msg;
      } catch {
        // fall through
      }
    }
    const err = new Error(msg);
    err.status = res.status;
    throw err;
  }
  return res;
}

async function fetchWithTimeout(url, opts = {}) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(url, { ...opts, signal: controller.signal });
    return await handleResponse(res);
  } finally {
    clearTimeout(timeout);
  }
}

export const authClient = {
  async register({ email, password }) {
    const res = await fetchWithTimeout(`${BASE}/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...getHeaders(true) },
      body: JSON.stringify({ email, password }),
    });
    return res.json();
  },

  async login({ email, password }) {
    const res = await fetchWithTimeout(`${BASE}/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...getHeaders(true) },
      body: JSON.stringify({ email, password }),
    });
    return res.json();
  },

  async logout() {
    try {
      const res = await fetchWithTimeout(`${BASE}/auth/logout`, {
        method: "POST",
        headers: { ...getHeaders(true) },
      });
      return res.json();
    } catch {
      // Ignore errors on logout
    }
  },

  async me() {
    const res = await fetchWithTimeout(`${BASE}/auth/me`, {
      method: "GET",
      headers: getHeaders(),
    });
    return res.json();
  },

  async getWallet() {
    const res = await fetchWithTimeout(`${BASE}/credits/me`, {
      method: "GET",
      headers: getHeaders(),
    });
    return res.json();
  },

  async getLedger({ limit = 50, offset = 0 } = {}) {
    const res = await fetchWithTimeout(
      `${BASE}/credits/ledger?limit=${limit}&offset=${offset}`,
      { method: "GET", headers: getHeaders() }
    );
    return res.json();
  },
};
