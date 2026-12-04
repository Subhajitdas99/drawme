const API_KEY = process.env.POLLINATIONS_API_KEY || "";
const IMAGE_BASE = process.env.POLLINATIONS_IMAGE_BASE || "https://gen.pollinations.ai";
const TEXT_BASE = process.env.POLLINATIONS_TEXT_BASE || "https://text.pollinations.ai";
const DEFAULT_MODEL = "black-forest-labs/flux.1-schnell";

const SUPPORTED_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const MAX_RESPONSE_BYTES = 20 * 1024 * 1024;

const IS_TEST_MODE = process.env.NODE_ENV === "test" && process.env.POLLINATIONS_API_KEY === "test-key";

// Retry configuration
const MAX_RETRIES = 2;
const BASE_RETRY_DELAY_MS = 1000;
const MAX_RETRY_DELAY_MS = 10000;

// Circuit breaker configuration
const CIRCUIT_BREAKER_THRESHOLD = 5; // failures before opening
const CIRCUIT_BREAKER_TIMEOUT_MS = 60000; // time before half-open
const CIRCUIT_BREAKER_SUCCESS_THRESHOLD = 2; // successes in half-open before closing

let circuitBreakerState = {
  failures: 0,
  lastFailureTime: 0,
  state: "closed", // closed, open, half-open
  halfOpenSuccesses: 0,
};

function validateApiKey() {
  if (!API_KEY) {
    throw new Error("POLLINATIONS_API_KEY is required but not set.");
  }
  if (API_KEY === "test-key" && process.env.NODE_ENV === "production") {
    throw new Error("Test POLLINATIONS_API_KEY detected in production.");
  }
}

function buildImageUrl(prompt, { width = 512, height = 512, seed, model = DEFAULT_MODEL } = {}) {
  const encoded = encodeURIComponent(prompt);
  const params = new URLSearchParams({ width: String(width), height: String(height) });
  if (seed !== undefined) params.set("seed", String(seed));
  if (model) params.set("model", model);
  return `${IMAGE_BASE}/image/${encoded}?${params.toString()}`;
}

function buildTextUrl(question) {
  const encoded = encodeURIComponent(question);
  return `${TEXT_BASE}/${encoded}`;
}

function normalizeError(status, message, retryAfter) {
  const err = new Error(message);
  err.status = status;
  err.retryAfter = retryAfter;
  return err;
}

function buildHeaders() {
  validateApiKey();
  return { Authorization: `Bearer ${API_KEY}` };
}

function circuitBreakerCheck() {
  const now = Date.now();
  if (circuitBreakerState.state === "open") {
    if (now - circuitBreakerState.lastFailureTime >= CIRCUIT_BREAKER_TIMEOUT_MS) {
      circuitBreakerState.state = "half-open";
      circuitBreakerState.halfOpenSuccesses = 0;
    } else {
      throw normalizeError(503, "AI service temporarily unavailable (circuit breaker open).", null);
    }
  }
}

function circuitBreakerRecordSuccess() {
  if (circuitBreakerState.state === "half-open") {
    circuitBreakerState.halfOpenSuccesses++;
    if (circuitBreakerState.halfOpenSuccesses >= CIRCUIT_BREAKER_SUCCESS_THRESHOLD) {
      circuitBreakerState.state = "closed";
      circuitBreakerState.failures = 0;
      circuitBreakerState.halfOpenSuccesses = 0;
    }
  } else if (circuitBreakerState.state === "closed") {
    circuitBreakerState.failures = 0;
  }
}

function circuitBreakerRecordFailure() {
  circuitBreakerState.failures++;
  circuitBreakerState.lastFailureTime = Date.now();
  if (circuitBreakerState.state === "half-open") {
    circuitBreakerState.state = "open";
    circuitBreakerState.halfOpenSuccesses = 0;
  } else if (circuitBreakerState.state === "closed" && circuitBreakerState.failures >= CIRCUIT_BREAKER_THRESHOLD) {
    circuitBreakerState.state = "open";
  }
}

function calculateRetryDelay(attempt, retryAfter) {
  if (retryAfter) {
    return Math.min(retryAfter * 1000, MAX_RETRY_DELAY_MS);
  }
  const delay = BASE_RETRY_DELAY_MS * Math.pow(2, attempt);
  const jitter = Math.random() * 0.3 * delay;
  return Math.min(delay + jitter, MAX_RETRY_DELAY_MS);
}

function buildHeaders() {
  validateApiKey();
  return { Authorization: `Bearer ${API_KEY}` };
}

async function fetchWithTimeout(url, opts = {}) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), opts.timeoutMs || 30000);
  try {
    const res = await fetch(url, { ...opts, signal: controller.signal });
    return res;
  } finally {
    clearTimeout(timeout);
  }
}

async function fetchWithRetry(url, opts = {}) {
  let lastError;
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    circuitBreakerCheck();
    try {
      const res = await fetchWithTimeout(url, {
        ...opts,
        headers: { ...opts.headers, ...buildHeaders() },
      });

      if (res.status === 401) {
        throw normalizeError(401, "Invalid or missing Pollinations API key. Please configure POLLINATIONS_API_KEY.", null);
      }

      if (res.status === 402 || res.status === 429) {
        const retryAfter = res.headers.get("retry-after");
        const delay = retryAfter ? Math.min(parseInt(retryAfter, 10) * 1000, MAX_RETRY_DELAY_MS) : 0;
        if (attempt < MAX_RETRIES && delay > 0) {
          await new Promise(r => setTimeout(r, delay));
          continue;
        }
        throw normalizeError(res.status, `Generation limit reached. Please wait before trying again.${retryAfter ? ` Retry after ${retryAfter} seconds.` : ""}`, retryAfter);
      }

      if (res.status === 403) {
        throw normalizeError(403, "Generation request was rejected by the AI service.", null);
      }

      if (res.status === 404) {
        throw normalizeError(404, "AI image generation endpoint not found. The provider may have changed its API.", null);
      }

      if (!res.ok) {
        const retryAfter = res.headers.get("retry-after");
        if (attempt < MAX_RETRIES && (res.status >= 500 || res.status === 429)) {
          const delay = calculateRetryDelay(attempt, retryAfter ? parseInt(retryAfter, 10) : null);
          await new Promise(r => setTimeout(r, delay));
          continue;
        }
        throw normalizeError(res.status || 502, `Image generation failed (${res.status}).`, retryAfter);
      }

      const contentType = res.headers.get("content-type") || "";
      const type = contentType.split(";")[0].trim();
      if (!SUPPORTED_IMAGE_TYPES.has(type)) {
        throw normalizeError(502, `Unexpected provider response type: ${type || "none"}`);
      }

      const buffer = await res.arrayBuffer();
      if (buffer.byteLength > MAX_RESPONSE_BYTES) {
        throw normalizeError(502, "Generated image exceeds size limit.");
      }

      circuitBreakerRecordSuccess();
      return { buffer: Buffer.from(buffer), contentType: type };
    } catch (err) {
      lastError = err;
      if (err.status && (err.status === 401 || err.status === 403 || err.status === 404)) {
        circuitBreakerRecordFailure();
        throw err;
      }
      if (attempt < MAX_RETRIES && (!err.status || err.status >= 500 || err.status === 429)) {
        const retryAfter = err.retryAfter ? parseInt(err.retryAfter, 10) : null;
        const delay = calculateRetryDelay(attempt, retryAfter);
        await new Promise(r => setTimeout(r, delay));
        continue;
      }
      circuitBreakerRecordFailure();
      throw err;
    }
  }
  circuitBreakerRecordFailure();
  throw lastError;
}

async function generateImage(prompt, options = {}) {
  if (IS_TEST_MODE) {
    return { buffer: Buffer.from("fake-image-data", "utf8"), contentType: "image/jpeg" };
  }

  const url = buildImageUrl(prompt, options);
  return fetchWithRetry(url, { timeoutMs: 60000 });
}

async function getSuggestions(question) {
  if (IS_TEST_MODE) {
    return { text: "- **Typography** — Use a bolder font.\n- **Alignment** — Center the text." };
  }

  const url = buildTextUrl(question);
  return fetchWithRetry(url, { timeoutMs: 30000 });
}

function normalizeError(status, message, retryAfter) {
  const err = new Error(message);
  err.status = status;
  err.retryAfter = retryAfter;
  return err;
}

function buildImageUrl(prompt, { width = 512, height = 512, seed, model = DEFAULT_MODEL } = {}) {
  const encoded = encodeURIComponent(prompt);
  const params = new URLSearchParams({ width: String(width), height: String(height) });
  if (seed !== undefined) params.set("seed", String(seed));
  if (model) params.set("model", model);
  return `${IMAGE_BASE}/image/${encoded}?${params.toString()}`;
}

function buildTextUrl(question) {
  const encoded = encodeURIComponent(question);
  return `${TEXT_BASE}/${encoded}`;
}

function validateApiKey() {
  if (!API_KEY) {
    throw new Error("POLLINATIONS_API_KEY is required but not set.");
  }
  if (API_KEY === "test-key" && process.env.NODE_ENV === "production") {
    throw new Error("Test POLLINATIONS_API_KEY detected in production.");
  }
}

function circuitBreakerCheck() {
  const now = Date.now();
  if (circuitBreakerState.state === "open") {
    if (now - circuitBreakerState.lastFailureTime >= CIRCUIT_BREAKER_TIMEOUT_MS) {
      circuitBreakerState.state = "half-open";
      circuitBreakerState.halfOpenSuccesses = 0;
    } else {
      throw normalizeError(503, "AI service temporarily unavailable (circuit breaker open).", null);
    }
  }
}

function circuitBreakerRecordSuccess() {
  if (circuitBreakerState.state === "half-open") {
    circuitBreakerState.halfOpenSuccesses++;
    if (circuitBreakerState.halfOpenSuccesses >= CIRCUIT_BREAKER_SUCCESS_THRESHOLD) {
      circuitBreakerState.state = "closed";
      circuitBreakerState.failures = 0;
      circuitBreakerState.halfOpenSuccesses = 0;
    }
  } else if (circuitBreakerState.state === "closed") {
    circuitBreakerState.failures = 0;
  }
}

function circuitBreakerRecordFailure() {
  circuitBreakerState.failures++;
  circuitBreakerState.lastFailureTime = Date.now();
  if (circuitBreakerState.state === "half-open") {
    circuitBreakerState.state = "open";
    circuitBreakerState.halfOpenSuccesses = 0;
  } else if (circuitBreakerState.state === "closed" && circuitBreakerState.failures >= CIRCUIT_BREAKER_THRESHOLD) {
    circuitBreakerState.state = "open";
  }
}

function calculateRetryDelay(attempt, retryAfter) {
  if (retryAfter) {
    return Math.min(retryAfter * 1000, MAX_RETRY_DELAY_MS);
  }
  const delay = BASE_RETRY_DELAY_MS * Math.pow(2, attempt);
  const jitter = Math.random() * 0.3 * delay;
  return Math.min(delay + jitter, MAX_RETRY_DELAY_MS);
}

function buildHeaders() {
  validateApiKey();
  return { Authorization: `Bearer ${API_KEY}` };
}

async function fetchWithTimeout(url, opts = {}) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), opts.timeoutMs || 30000);
  try {
    const res = await fetch(url, { ...opts, signal: controller.signal });
    return res;
  } finally {
    clearTimeout(timeout);
  }
}

function circuitBreakerCheck() {
  const now = Date.now();
  if (circuitBreakerState.state === "open") {
    if (now - circuitBreakerState.lastFailureTime >= CIRCUIT_BREAKER_TIMEOUT_MS) {
      circuitBreakerState.state = "half-open";
      circuitBreakerState.halfOpenSuccesses = 0;
    } else {
      throw normalizeError(503, "AI service temporarily unavailable (circuit breaker open).", null);
    }
  }
}

function circuitBreakerRecordSuccess() {
  if (circuitBreakerState.state === "half-open") {
    circuitBreakerState.halfOpenSuccesses++;
    if (circuitBreakerState.halfOpenSuccesses >= CIRCUIT_BREAKER_SUCCESS_THRESHOLD) {
      circuitBreakerState.state = "closed";
      circuitBreakerState.failures = 0;
      circuitBreakerState.halfOpenSuccesses = 0;
    }
  } else if (circuitBreakerState.state === "closed") {
    circuitBreakerState.failures = 0;
  }
}

function circuitBreakerRecordFailure() {
  circuitBreakerState.failures++;
  circuitBreakerState.lastFailureTime = Date.now();
  if (circuitBreakerState.state === "half-open") {
    circuitBreakerState.state = "open";
    circuitBreakerState.halfOpenSuccesses = 0;
  } else if (circuitBreakerState.state === "closed" && circuitBreakerState.failures >= CIRCUIT_BREAKER_THRESHOLD) {
    circuitBreakerState.state = "open";
  }
}

function calculateRetryDelay(attempt, retryAfter) {
  if (retryAfter) {
    return Math.min(retryAfter * 1000, MAX_RETRY_DELAY_MS);
  }
  const delay = BASE_RETRY_DELAY_MS * Math.pow(2, attempt);
  const jitter = Math.random() * 0.3 * delay;
  return Math.min(delay + jitter, MAX_RETRY_DELAY_MS);
}

function buildHeaders() {
  validateApiKey();
  return { Authorization: `Bearer ${API_KEY}` };
}

async function fetchWithTimeout(url, opts = {}) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), opts.timeoutMs || 30000);
  try {
    const res = await fetch(url, { ...opts, signal: controller.signal });
    return res;
  } finally {
    clearTimeout(timeout);
  }
}

async function fetchWithRetry(url, opts = {}) {
  let lastError;
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    circuitBreakerCheck();
    try {
      const res = await fetchWithTimeout(url, {
        ...opts,
        headers: { ...opts.headers, ...buildHeaders() },
      });

      if (res.status === 401) {
        throw normalizeError(401, "Invalid or missing Pollinations API key. Please configure POLLINATIONS_API_KEY.", null);
      }

      if (res.status === 402 || res.status === 429) {
        const retryAfter = res.headers.get("retry-after");
        const delay = retryAfter ? Math.min(parseInt(retryAfter, 10) * 1000, MAX_RETRY_DELAY_MS) : 0;
        if (attempt < MAX_RETRIES && delay > 0) {
          await new Promise(r => setTimeout(r, delay));
          continue;
        }
        throw normalizeError(res.status, `Generation limit reached. Please wait before trying again.${retryAfter ? ` Retry after ${retryAfter} seconds.` : ""}`, retryAfter);
      }

      if (res.status === 403) {
        throw normalizeError(403, "Generation request was rejected by the AI service.", null);
      }

      if (res.status === 404) {
        throw normalizeError(404, "AI image generation endpoint not found. The provider may have changed its API.", null);
      }

      if (!res.ok) {
        const retryAfter = res.headers.get("retry-after");
        if (attempt < MAX_RETRIES && (res.status >= 500 || res.status === 429)) {
          const delay = calculateRetryDelay(attempt, retryAfter ? parseInt(retryAfter, 10) : null);
          await new Promise(r => setTimeout(r, delay));
          continue;
        }
        throw normalizeError(res.status || 502, `Image generation failed (${res.status}).`, retryAfter);
      }

      const contentType = res.headers.get("content-type") || "";
      const type = contentType.split(";")[0].trim();
      if (!SUPPORTED_IMAGE_TYPES.has(type)) {
        throw normalizeError(502, `Unexpected provider response type: ${type || "none"}`);
      }

      const buffer = await res.arrayBuffer();
      if (buffer.byteLength > MAX_RESPONSE_BYTES) {
        throw normalizeError(502, "Generated image exceeds size limit.");
      }

      circuitBreakerRecordSuccess();
      return { buffer: Buffer.from(buffer), contentType: type };
    } catch (err) {
      lastError = err;
      if (err.status && (err.status === 401 || err.status === 403 || err.status === 404)) {
        circuitBreakerRecordFailure();
        throw err;
      }
      if (attempt < MAX_RETRIES && (!err.status || err.status >= 500 || err.status === 429)) {
        const retryAfter = err.retryAfter ? parseInt(err.retryAfter, 10) : null;
        const delay = calculateRetryDelay(attempt, retryAfter);
        await new Promise(r => setTimeout(r, delay));
        continue;
      }
      circuitBreakerRecordFailure();
      throw err;
    }
  }
  circuitBreakerRecordFailure();
  throw lastError;
}

async function generateImage(prompt, options = {}) {
  if (IS_TEST_MODE) {
    return { buffer: Buffer.from("fake-image-data", "utf8"), contentType: "image/jpeg" };
  }

  const url = buildImageUrl(prompt, options);
  return fetchWithRetry(url, { timeoutMs: 60000 });
}

async function getSuggestions(question) {
  if (IS_TEST_MODE) {
    return { text: "- **Typography** — Use a bolder font.\n- **Alignment** — Center the text." };
  }

  const url = buildTextUrl(question);
  return fetchWithRetry(url, { timeoutMs: 30000 });
}

function normalizeError(status, message, retryAfter) {
  const err = new Error(message);
  err.status = status;
  err.retryAfter = retryAfter;
  return err;
}

function buildImageUrl(prompt, { width = 512, height = 512, seed, model = DEFAULT_MODEL } = {}) {
  const encoded = encodeURIComponent(prompt);
  const params = new URLSearchParams({ width: String(width), height: String(height) });
  if (seed !== undefined) params.set("seed", String(seed));
  if (model) params.set("model", model);
  return `${IMAGE_BASE}/image/${encoded}?${params.toString()}`;
}

function buildTextUrl(question) {
  const encoded = encodeURIComponent(question);
  return `${TEXT_BASE}/${encoded}`;
}

function validateApiKey() {
  if (!API_KEY) {
    throw new Error("POLLINATIONS_API_KEY is required but not set.");
  }
  if (API_KEY === "test-key" && process.env.NODE_ENV === "production") {
    throw new Error("Test POLLINATIONS_API_KEY detected in production.");
  }
}

function circuitBreakerCheck() {
  const now = Date.now();
  if (circuitBreakerState.state === "open") {
    if (now - circuitBreakerState.lastFailureTime >= CIRCUIT_BREAKER_TIMEOUT_MS) {
      circuitBreakerState.state = "half-open";
      circuitBreakerState.halfOpenSuccesses = 0;
    } else {
      throw normalizeError(503, "AI service temporarily unavailable (circuit breaker open).", null);
    }
  }
}

function circuitBreakerRecordSuccess() {
  if (circuitBreakerState.state === "half-open") {
    circuitBreakerState.halfOpenSuccesses++;
    if (circuitBreakerState.halfOpenSuccesses >= CIRCUIT_BREAKER_SUCCESS_THRESHOLD) {
      circuitBreakerState.state = "closed";
      circuitBreakerState.failures = 0;
      circuitBreakerState.halfOpenSuccesses = 0;
    }
  } else if (circuitBreakerState.state === "closed") {
    circuitBreakerState.failures = 0;
  }
}

function circuitBreakerRecordFailure() {
  circuitBreakerState.failures++;
  circuitBreakerState.lastFailureTime = Date.now();
  if (circuitBreakerState.state === "half-open") {
    circuitBreakerState.state = "open";
    circuitBreakerState.halfOpenSuccesses = 0;
  } else if (circuitBreakerState.state === "closed" && circuitBreakerState.failures >= CIRCUIT_BREAKER_THRESHOLD) {
    circuitBreakerState.state = "open";
  }
}

function calculateRetryDelay(attempt, retryAfter) {
  if (retryAfter) {
    return Math.min(retryAfter * 1000, MAX_RETRY_DELAY_MS);
  }
  const delay = BASE_RETRY_DELAY_MS * Math.pow(2, attempt);
  const jitter = Math.random() * 0.3 * delay;
  return Math.min(delay + jitter, MAX_RETRY_DELAY_MS);
}

function buildHeaders() {
  validateApiKey();
  return { Authorization: `Bearer ${API_KEY}` };
}

async function fetchWithTimeout(url, opts = {}) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), opts.timeoutMs || 30000);
  try {
    const res = await fetch(url, { ...opts, signal: controller.signal });
    return res;
  } finally {
    clearTimeout(timeout);
  }
}

async function fetchWithRetry(url, opts = {}) {
  let lastError;
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    circuitBreakerCheck();
    try {
      const res = await fetchWithTimeout(url, {
        ...opts,
        headers: { ...opts.headers, ...buildHeaders() },
      });

      if (res.status === 401) {
        throw normalizeError(401, "Invalid or missing Pollinations API key. Please configure POLLINATIONS_API_KEY.", null);
      }

      if (res.status === 402 || res.status === 429) {
        const retryAfter = res.headers.get("retry-after");
        const delay = retryAfter ? Math.min(parseInt(retryAfter, 10) * 1000, MAX_RETRY_DELAY_MS) : 0;
        if (attempt < MAX_RETRIES && delay > 0) {
          await new Promise(r => setTimeout(r, delay));
          continue;
        }
        throw normalizeError(res.status, `Generation limit reached. Please wait before trying again.${retryAfter ? ` Retry after ${retryAfter} seconds.` : ""}`, retryAfter);
      }

      if (res.status === 403) {
        throw normalizeError(403, "Generation request was rejected by the AI service.", null);
      }

      if (res.status === 404) {
        throw normalizeError(404, "AI image generation endpoint not found. The provider may have changed its API.", null);
      }

      if (!res.ok) {
        const retryAfter = res.headers.get("retry-after");
        if (attempt < MAX_RETRIES && (res.status >= 500 || res.status === 429)) {
          const delay = calculateRetryDelay(attempt, retryAfter ? parseInt(retryAfter, 10) : null);
          await new Promise(r => setTimeout(r, delay));
          continue;
        }
        throw normalizeError(res.status || 502, `Image generation failed (${res.status}).`, retryAfter);
      }

      const contentType = res.headers.get("content-type") || "";
      const type = contentType.split(";")[0].trim();
      if (!SUPPORTED_IMAGE_TYPES.has(type)) {
        throw normalizeError(502, `Unexpected provider response type: ${type || "none"}`);
      }

      const buffer = await res.arrayBuffer();
      if (buffer.byteLength > MAX_RESPONSE_BYTES) {
        throw normalizeError(502, "Generated image exceeds size limit.");
      }

      circuitBreakerRecordSuccess();
      return { buffer: Buffer.from(buffer), contentType: type };
    } catch (err) {
      lastError = err;
      if (err.status && (err.status === 401 || err.status === 403 || err.status === 404)) {
        circuitBreakerRecordFailure();
        throw err;
      }
      if (attempt < MAX_RETRIES && (!err.status || err.status >= 500 || err.status === 429)) {
        const retryAfter = err.retryAfter ? parseInt(err.retryAfter, 10) : null;
        const delay = calculateRetryDelay(attempt, retryAfter);
        await new Promise(r => setTimeout(r, delay));
        continue;
      }
      circuitBreakerRecordFailure();
      throw err;
    }
  }
  circuitBreakerRecordFailure();
  throw lastError;
}

async function generateImage(prompt, options = {}) {
  if (IS_TEST_MODE) {
    return { buffer: Buffer.from("fake-image-data", "utf8"), contentType: "image/jpeg" };
  }

  const url = buildImageUrl(prompt, options);
  return fetchWithRetry(url, { timeoutMs: 60000 });
}

async function getSuggestions(question) {
  if (IS_TEST_MODE) {
    return { text: "- **Typography** — Use a bolder font.\n- **Alignment** — Center the text." };
  }

  const url = buildTextUrl(question);
  return fetchWithRetry(url, { timeoutMs: 30000 });
}

module.exports = {
  generateImage,
  getSuggestions,
  normalizeError,
  DEFAULT_MODEL,
  circuitBreakerState,
  circuitBreakerCheck,
  circuitBreakerRecordSuccess,
  circuitBreakerRecordFailure,
  CIRCUIT_BREAKER_THRESHOLD,
  CIRCUIT_BREAKER_TIMEOUT_MS,
  CIRCUIT_BREAKER_SUCCESS_THRESHOLD,
  MAX_RETRIES,
  BASE_RETRY_DELAY_MS,
  MAX_RETRY_DELAY_MS,
};