// Freemium MVP Backend Tests
// Uses in-memory SQLite and mock AI provider (test mode in pollinationsAdapter)

process.env.DATABASE_PATH = ":memory:";
process.env.JWT_SECRET = "test-secret-key-that-is-at-least-32-chars-long";
process.env.NODE_ENV = "test";
process.env.POLLINATIONS_API_KEY = "test-key";

const http = require("http");
const { initDb } = require("../db/init");

// Initialize database
const db = initDb();

// Helper to make HTTP requests
function request(method, path, body, cookie = null, includeXsrfHeader = false) {
  return new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : null;
    const headers = {
      "Content-Type": "application/json",
    };
    if (cookie) headers.Cookie = cookie;
    if (includeXsrfHeader && xsrfToken) headers["X-XSRF-TOKEN"] = xsrfToken;
    if (data) headers["Content-Length"] = Buffer.byteLength(data);
    const options = {
      hostname: "localhost",
      port: 3999,
      path,
      method,
      headers,
    };
    const req = http.request(options, (res) => {
      let bodyStr = "";
      res.on("data", (chunk) => (bodyStr += chunk));
      res.on("end", () => {
        const cookies = res.headers["set-cookie"] || [];
        resolve({ status: res.statusCode, headers: res.headers, body: bodyStr, cookies });
      });
    });
    req.setTimeout(10000, () => {
      req.destroy(new Error("Request timeout"));
    });
    req.on("error", reject);
    if (data) req.write(data);
    req.end();
  });
}

let server;
let authCookie = null;
let xsrfToken = null;

function buildCookieHeader() {
  const parts = [];
  if (authCookie) parts.push(authCookie);
  if (xsrfToken) parts.push(`XSRF-TOKEN=${xsrfToken}`);
  return parts.length > 0 ? parts.join("; ") : null;
}

async function startServer() {
  return new Promise((resolve) => {
    const app = require("../server");
    server = app.listen(3999, () => resolve());
  });
}

async function stopServer() {
  return new Promise((resolve) => {
    server.close(() => resolve());
  });
}

async function register(email, password) {
  const res = await request("POST", "/api/auth/register", { email, password }, null, false);
  const setCookie = res.headers["set-cookie"] || [];
  const sessionCookie = setCookie.find((c) => c.startsWith("drawme_session="));
  const xsrfCookie = setCookie.find((c) => c.startsWith("XSRF-TOKEN="));
  if (sessionCookie) authCookie = sessionCookie.split(";")[0];
  if (xsrfCookie) xsrfToken = xsrfCookie.split(";")[0].split("=")[1];
  return res;
}

async function login(email, password) {
  const res = await request("POST", "/api/auth/login", { email, password }, null, false);
  const setCookie = res.headers["set-cookie"] || [];
  const sessionCookie = setCookie.find((c) => c.startsWith("drawme_session="));
  const xsrfCookie = setCookie.find((c) => c.startsWith("XSRF-TOKEN="));
  if (sessionCookie) authCookie = sessionCookie.split(";")[0];
  if (xsrfCookie) xsrfToken = xsrfCookie.split(";")[0].split("=")[1];
  return res;
}

async function get(path) {
  return request("GET", path, null, buildCookieHeader(), false);
}

async function post(path, body) {
  return request("POST", path, body, buildCookieHeader(), true);
}

beforeAll(async () => {
  await startServer();
});

afterAll(async () => {
  await stopServer();
});

describe("Authentication", () => {
  test("should register a new user", async () => {
    const res = await register("test@example.com", "password123");
    expect(res.status).toBe(201);
    const body = JSON.parse(res.body);
    expect(body.user.email).toBe("test@example.com");
    expect(authCookie).toBeDefined();
  });

  test("should reject duplicate email", async () => {
    const res = await register("test@example.com", "password123");
    expect(res.status).toBe(409);
  });

  test("should reject invalid email", async () => {
    const res = await register("not-an-email", "password123");
    expect(res.status).toBe(400);
  });

  test("should reject short password", async () => {
    const res = await register("test2@example.com", "short");
    expect(res.status).toBe(400);
  });

  test("should login successfully", async () => {
    const res = await login("test@example.com", "password123");
    expect(res.status).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.user.email).toBe("test@example.com");
  });

  test("should reject invalid password", async () => {
    const res = await login("test@example.com", "wrongpassword");
    expect(res.status).toBe(401);
  });

  test("should get current user", async () => {
    const res = await get("/api/auth/me");
    expect(res.status).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.user.email).toBe("test@example.com");
  });

  test("should reject unauthenticated access", async () => {
    const oldCookie = authCookie;
    authCookie = null;
    const res = await get("/api/auth/me");
    expect(res.status).toBe(401);
    authCookie = oldCookie;
  });

  test("should logout successfully", async () => {
    const res = await post("/api/auth/logout", {});
    expect(res.status).toBe(200);
    authCookie = null;
  });

  test("should reject access after logout", async () => {
    const res = await get("/api/auth/me");
    expect(res.status).toBe(401);
  });
});

describe("Credit Wallet", () => {
  beforeAll(async () => {
    await register("credittest@example.com", "password123");
  });

  test("new account should have 6 credits (3 signup + 3 monthly)", async () => {
    const res = await get("/api/credits/me");
    expect(res.status).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.signupBonusBalance).toBe(3);
    expect(body.monthlyBalance).toBe(3);
    expect(body.totalAvailable).toBe(6);
  });

  test("monthly grant should not duplicate on repeated calls", async () => {
    const res1 = await get("/api/credits/me");
    const body1 = JSON.parse(res1.body);
    expect(body1.monthlyBalance).toBe(3);

    const res2 = await get("/api/credits/me");
    const body2 = JSON.parse(res2.body);
    expect(body2.monthlyBalance).toBe(3);
    expect(body2.totalAvailable).toBe(6);
  });

  test("should return ledger entries", async () => {
    const res = await get("/api/credits/ledger");
    expect(res.status).toBe(200);
    const body = JSON.parse(res.body);
    expect(Array.isArray(body.ledger)).toBe(true);
    expect(body.ledger.length).toBeGreaterThanOrEqual(2);
  });

  test("should have signup_bonus and monthly_grant in ledger", async () => {
    const res = await get("/api/credits/ledger");
    const body = JSON.parse(res.body);
    const types = body.ledger.map((e) => e.transaction_type);
    expect(types).toContain("signup_bonus");
    expect(types).toContain("monthly_grant");
  });
});

describe("AI Generation with Credits", () => {
  beforeAll(async () => {
    await register("genuser@example.com", "password123");
  });

  test("should reject generation without auth", async () => {
    const oldCookie = authCookie;
    authCookie = null;
    const res = await post("/api/ai/generate", {
      prompt: "test",
      style: "Minimal",
      placement: "front",
      idempotencyKey: "test-key-1",
    });
    expect(res.status).toBe(401);
    authCookie = oldCookie;
  });

  test("should successfully generate and consume 1 credit", async () => {
    const res = await post("/api/ai/generate", {
      prompt: "test generation",
      style: "Minimal",
      placement: "front",
      idempotencyKey: "gen-key-1",
    });
    expect(res.status).toBe(200);

    // Check wallet was updated
    const walletRes = await get("/api/credits/me");
    const wallet = JSON.parse(walletRes.body);
    expect(wallet.totalAvailable).toBe(5); // Started with 6, used 1
  });

  test("should reject generation with insufficient credits", async () => {
    // Use remaining 5 credits
    for (let i = 2; i < 7; i++) {
      await post("/api/ai/generate", {
        prompt: `test prompt ${i}`,
        style: "Minimal",
        placement: "front",
        idempotencyKey: `gen-key-${i}`,
      });
    }

    // Now try one more - should fail with insufficient credits
    const res = await post("/api/ai/generate", {
      prompt: "should fail",
      style: "Minimal",
      placement: "front",
      idempotencyKey: "gen-key-no-credits",
    });
    expect(res.status).toBe(402);
  });

  test("should not double charge for duplicate idempotency key", async () => {
    // Register and login a fresh user
    await register("idempotency@example.com", "password123");
    const oldCookie = authCookie;
    await login("idempotency@example.com", "password123");

    const key = "unique-idempotency-key-123";
    const res1 = await post("/api/ai/generate", {
      prompt: "test duplicate",
      style: "Minimal",
      placement: "front",
      idempotencyKey: key,
    });
    expect(res1.status).toBe(200);

    const res2 = await post("/api/ai/generate", {
      prompt: "test duplicate",
      style: "Minimal",
      placement: "front",
      idempotencyKey: key,
    });
    expect(res2.status).toBe(200);
    const body2 = JSON.parse(res2.body);
    expect(body2.fromCache).toBe(true);

    authCookie = oldCookie;
  });
});

describe("Health", () => {
  test("health endpoint should work", async () => {
    const res = await request("GET", "/api/health");
    expect(res.status).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.status).toBe("ok");
  });
});
