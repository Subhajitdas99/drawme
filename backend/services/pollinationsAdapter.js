const API_KEY = process.env.POLLINATIONS_API_KEY || "";
const IMAGE_BASE = process.env.POLLINATIONS_IMAGE_BASE || "https://gen.pollinations.ai";
const TEXT_BASE = process.env.POLLINATIONS_TEXT_BASE || "https://text.pollinations.ai";

const DEFAULT_MODEL = "black-forest-labs/flux.1-schnell";

const SUPPORTED_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const MAX_RESPONSE_BYTES = 20 * 1024 * 1024;

const IS_TEST_MODE = process.env.NODE_ENV === "test" && process.env.POLLINATIONS_API_KEY === "test-key";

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
  if (!API_KEY) {
    throw normalizeError(401, "AI service not configured. A Pollinations API key is required. Set POLLINATIONS_API_KEY in backend/.env.", null);
  }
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

async function generateImage(prompt, options = {}) {
  if (IS_TEST_MODE) {
    return { buffer: Buffer.from("fake-image-data", "utf8"), contentType: "image/jpeg" };
  }

  const headers = buildHeaders();
  const url = buildImageUrl(prompt, options);
  const res = await fetchWithTimeout(url, {
    timeoutMs: 60000,
    headers,
  });

  if (res.status === 401) {
    throw normalizeError(401, "Invalid or missing Pollinations API key. Please configure POLLINATIONS_API_KEY.", null);
  }

  if (res.status === 402 || res.status === 429) {
    const retryAfter = res.headers.get("retry-after");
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

  return { buffer: Buffer.from(buffer), contentType: type };
}

async function getSuggestions(question) {
  if (IS_TEST_MODE) {
    return { text: "- **Typography** — Use a bolder font.\n- **Alignment** — Center the text." };
  }

  const headers = buildHeaders();
  const url = buildTextUrl(question);
  const res = await fetchWithTimeout(url, {
    timeoutMs: 30000,
    headers,
  });

  if (res.status === 401) {
    throw normalizeError(401, "Invalid or missing Pollinations API key. Please configure POLLINATIONS_API_KEY.", null);
  }

  if (res.status === 402 || res.status === 429) {
    const retryAfter = res.headers.get("retry-after");
    throw normalizeError(res.status, `Suggestions limit reached. Please wait before trying again.${retryAfter ? ` Retry after ${retryAfter} seconds.` : ""}`, retryAfter);
  }

  if (res.status === 403) {
    throw normalizeError(403, "Suggestions request was rejected by the AI service.", null);
  }

  if (res.status === 404) {
    throw normalizeError(404, "AI suggestions endpoint not found. The provider may have changed its API.", null);
  }

  if (!res.ok) {
    const retryAfter = res.headers.get("retry-after");
    throw normalizeError(res.status || 502, `Suggestions request failed (${res.status}).`, retryAfter);
  }

  const text = await res.text();
  if (!text || text.trim().length === 0) {
    throw normalizeError(502, "No suggestions returned from provider.");
  }

  return { text };
}

module.exports = { generateImage, getSuggestions, normalizeError, DEFAULT_MODEL };
