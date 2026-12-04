// Centralized HTTP client for AI Studio API calls.
// Calls local /api/ai/* routes (proxied to Express backend in dev).

import { AIProviderError } from "./aiProvider.js";

const BASE = "/api/ai";

const REQUEST_TIMEOUT_MS = 60000;
const MAX_RETRIES = 2;

// In-flight request dedup: prevents duplicate simultaneous calls.
const inFlight = new Map();

function clearInFlight(key) {
  inFlight.delete(key);
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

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
  const retryAfter = res.headers.get("retry-after");
  const contentType = res.headers.get("content-type") || "";

  if (res.status === 401) {
    const msg = "Authentication required. Please log in to generate designs.";
    throw new AIProviderError(msg, { status: res.status, retryAfter: null });
  }

  if (res.status === 402 || res.status === 429) {
    const msg = `Generation limit reached. Please wait before trying again.${retryAfter ? ` Retry after ${retryAfter} seconds.` : ""}`;
    throw new AIProviderError(msg, { status: res.status, retryAfter: retryAfter ? parseInt(retryAfter, 10) : null });
  }

  if (!res.ok) {
    let msg = `Request failed (${res.status}).`;
    if (contentType.includes("application/json")) {
      try {
        const body = await res.json();
        msg = body.error || msg;
      } catch {
        // fall back to default
      }
    } else {
      try {
        msg = await res.text();
        if (!msg) msg = `Request failed (${res.status}).`;
      } catch {
        // fall back to default
      }
    }
    throw new AIProviderError(msg, { status: res.status, retryAfter: retryAfter ? parseInt(retryAfter, 10) : null });
  }

  return res;
}

async function fetchWithRetry(url, opts) {
  let lastError;
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
      try {
        const res = await fetch(url, { ...opts, signal: controller.signal });
        return await handleResponse(res);
      } finally {
        clearTimeout(timeout);
      }
    } catch (err) {
      lastError = err;
      if (err instanceof AIProviderError) {
        // Don't retry 400/401/402/429/501 client/provider errors
        if (err.status && err.status < 500 && err.status !== 429) throw err;
        // Honor retry-after for rate limits
        if (err.retryAfter) {
          await sleep(err.retryAfter * 1000);
          continue;
        }
      }
      if (attempt < MAX_RETRIES) {
        await sleep(1000 * (attempt + 1));
        continue;
      }
      throw lastError;
    }
  }
  throw lastError;
}

export class AIClient {
  constructor(base = BASE) {
    this.base = base;
  }

  async generateImage({ prompt, style, placement, seed, idempotencyKey }) {
    // Deduplication key includes all generation-affecting parameters
    // Using idempotencyKey ensures distinct requests are not merged
    const key = `generate:${prompt}:${style}:${placement}:${seed}:${idempotencyKey}`;
    if (inFlight.has(key)) {
      return inFlight.get(key);
    }

    const promise = (async () => {
      const res = await fetchWithRetry(`${this.base}/generate`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getHeaders(true) },
        body: JSON.stringify({ prompt, style, placement, seed, idempotencyKey }),
      });

      const ct = res.headers.get("content-type") || "";
      if (!ct.startsWith("image/")) {
        throw new AIProviderError("Unexpected response type from image endpoint.", { status: 502 });
      }

      const blob = await res.blob();
      if (blob.size === 0) {
        throw new AIProviderError("Empty image response.", { status: 502 });
      }

      return { blob, contentType: blob.type };
    })();

    inFlight.set(key, promise);
    promise.finally(() => clearInFlight(key));
    return promise;
  }

  async getSuggestions({ instruction, objectType, dimensions, side }) {
    const key = `suggestions:${instruction}:${objectType}:${JSON.stringify(dimensions)}:${side}`;
    if (inFlight.has(key)) {
      return inFlight.get(key);
    }

    const promise = (async () => {
      const res = await fetchWithRetry(`${this.base}/suggestions`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getHeaders(true) },
        body: JSON.stringify({ instruction, objectType, dimensions, side }),
      });

      const ct = res.headers.get("content-type") || "";
      if (!ct.includes("application/json")) {
        throw new AIProviderError("Unexpected response type from suggestions endpoint.", { status: 502 });
      }

      const body = await res.json();
      return { suggestions: body.suggestions || "" };
    })();

    inFlight.set(key, promise);
    promise.finally(() => clearInFlight(key));
    return promise;
  }

  async healthCheck() {
    const res = await fetchWithRetry(`${this.base}/health`, { method: "GET" });
    return res.json();
  }
}

export const aiClient = new AIClient();
