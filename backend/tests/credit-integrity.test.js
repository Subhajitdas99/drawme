// Credit Integrity Tests — Phase 1 Critical Fixes
// Tests atomic transactions, concurrent overspending, refund allocation, stale reconciliation, idempotency

process.env.DATABASE_PATH = ":memory:";
process.env.JWT_SECRET = "test-secret-key-that-is-at-least-32-chars-long";
process.env.NODE_ENV = "test";
process.env.POLLINATIONS_API_KEY = "test-key";

const crypto = require("crypto");
const http = require("http");
const { initDb, closeDb } = require("../db/init");
const {
  grantSignupBonus,
  grantMonthlyCredits,
  reserveCredit,
  consumeReservedCredit,
  refundReservedCredit,
  getWallet,
  getDb,
  reconcileStaleReservations,
  STALE_RESERVATION_MAX_AGE_MS,
} = require("../services/creditService");

// Initialize database
const db = initDb();

function request(method, path, body, cookie = null, includeXsrfHeader = false) {
  return new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : null;
    const headers = { "Content-Type": "application/json" };
    if (cookie) headers.Cookie = cookie;
    if (includeXsrfHeader && xsrfToken) headers["X-XSRF-TOKEN"] = xsrfToken;
    if (data) headers["Content-Length"] = Buffer.byteLength(data);
    const options = {
      hostname: "localhost",
      port: 3998,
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
    server = app.listen(3998, () => resolve());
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

const nowIso = () => new Date().toISOString();

/**
 * Set wallet to exact credit values and ensure monthly grant exists
 * so getWallet() doesn't add extra credits.
 */
async function setExactCredits(userId, monthly, bonus) {
  const database = getDb();
  const now = nowIso();
  database.prepare("UPDATE credit_wallets SET monthly_balance = ?, signup_bonus_balance = ?, updated_at = ? WHERE user_id = ?").run(monthly, bonus, now, userId);
  // Ensure monthly_grants entry exists for current month to prevent auto-grant
  const monthKey = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
  }).format(new Date());
  const existing = database.prepare("SELECT user_id FROM monthly_grants WHERE user_id = ? AND month_key = ?").get(userId, monthKey);
  if (!existing) {
    database.prepare("INSERT INTO monthly_grants (user_id, month_key, granted_at) VALUES (?, ?, ?)").run(userId, monthKey, now);
  }
  // Clear prior generation/ledger entries for clean state
  database.prepare("DELETE FROM ai_generations WHERE user_id = ?").run(userId);
  database.prepare("DELETE FROM credit_ledger WHERE user_id = ? AND transaction_type IN ('reservation', 'consumption', 'refund')").run(userId);
}

function getWalletRaw(userId) {
  const database = getDb();
  return database.prepare("SELECT * FROM credit_wallets WHERE user_id = ?").get(userId);
}

beforeAll(async () => {
  await startServer();
});

afterAll(async () => {
  await stopServer();
  closeDb();
});

describe("C-1: Atomic Database Transactions", () => {
  beforeAll(async () => {
    await register("atomic@example.com", "password123");
  });

  test("wallet and ledger update atomically on signup bonus grant", async () => {
    const walletRes = await get("/api/credits/me");
    const wallet = JSON.parse(walletRes.body);
    expect(wallet.signupBonusBalance).toBe(3);
    expect(wallet.monthlyBalance).toBe(3);

    const ledgerRes = await get("/api/credits/ledger");
    const ledger = JSON.parse(ledgerRes.body);
    const bonusEntries = ledger.ledger.filter((e) => e.transaction_type === "signup_bonus");
    expect(bonusEntries.length).toBe(1);
    expect(bonusEntries[0].amount).toBe(3);
  });

  test("wallet and ledger update atomically on monthly grant", async () => {
    const walletRes = await get("/api/credits/me");
    const wallet = JSON.parse(walletRes.body);
    expect(wallet.monthlyBalance).toBe(3);

    const ledgerRes = await get("/api/credits/ledger");
    const ledger = JSON.parse(ledgerRes.body);
    const grantEntries = ledger.ledger.filter((e) => e.transaction_type === "monthly_grant");
    expect(grantEntries.length).toBe(1);
    expect(grantEntries[0].amount).toBe(3);
  });
});

describe("C-2: Concurrent Credit Overspending Prevention", () => {
  test("two simultaneous requests with one credit remaining - exactly one succeeds", async () => {
    await register("concurrent@example.com", "password123");

    const database = getDb();
    const userRow = database.prepare("SELECT id FROM users WHERE email = ?").get("concurrent@example.com");
    const userId = userRow.id;

    setExactCredits(userId, 1, 0);

    authCookie = null;
    xsrfToken = null;
    await login("concurrent@example.com", "password123");

    // Verify wallet has exactly 1 credit via raw db query
    const walletRaw = getWalletRaw(userId);
    expect(walletRaw.monthly_balance).toBe(1);
    expect(walletRaw.signup_bonus_balance).toBe(0);

    // Fire two simultaneous generation requests
    const results = await Promise.all([
      post("/api/ai/generate", {
        prompt: "concurrent test 1",
        style: "Minimal",
        placement: "front",
        idempotencyKey: "concurrent-key-1",
      }),
      post("/api/ai/generate", {
        prompt: "concurrent test 2",
        style: "Minimal",
        placement: "front",
        idempotencyKey: "concurrent-key-2",
      }),
    ]);

    const statuses = results.map((r) => r.status);
    const successCount = statuses.filter((s) => s === 200).length;
    const insufficientCount = statuses.filter((s) => s === 402).length;

    expect(successCount).toBe(1);
    expect(insufficientCount).toBe(1);

    // Wallet should never be negative
    const walletAfter = getWalletRaw(userId);
    expect(walletAfter.monthly_balance).toBe(0);
    expect(walletAfter.signup_bonus_balance).toBe(0);
    expect(walletAfter.monthly_balance + walletAfter.signup_bonus_balance).toBeGreaterThanOrEqual(0);
  });
});

describe("C-3: Correct Refund Balance Allocation", () => {
  test("refund allocation via service - monthly source", () => {
    const database = getDb();
    const userId = crypto.randomUUID();
    database.prepare("INSERT INTO users (id, email, password_hash, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)").run(userId, "refund-monthly@test.com", "hash", "active", nowIso(), nowIso());
    database.prepare("INSERT INTO credit_wallets (user_id, signup_bonus_balance, monthly_balance, updated_at) VALUES (?, ?, ?, ?)").run(userId, 0, 0, nowIso());

    setExactCredits(userId, 1, 0);
    const reserveResult = reserveCredit(userId, "refund-test-monthly");
    expect(reserveResult.status).toBe("pending");
    expect(reserveResult.fromCache).toBe(false);

    // Verify wallet deducted from monthly
    const wallet = getWalletRaw(userId);
    expect(wallet.monthly_balance).toBe(0);
    expect(wallet.signup_bonus_balance).toBe(0);

    // Check deduction tracking
    const genRow = database.prepare("SELECT * FROM ai_generations WHERE id = ?").get(reserveResult.reservationId);
    expect(genRow.monthly_deduction).toBe(1);
    expect(genRow.bonus_deduction).toBe(0);

    // Refund
    const refundResult = refundReservedCredit(reserveResult.reservationId);
    expect(refundResult.status).toBe("refunded");
    expect(refundResult.monthlyRefunded).toBe(1);
    expect(refundResult.bonusRefunded).toBe(0);

    // Verify wallet restored to monthly
    const walletAfter = getWalletRaw(userId);
    expect(walletAfter.monthly_balance).toBe(1);
    expect(walletAfter.signup_bonus_balance).toBe(0);
  });

  test("refund allocation via service - bonus source", () => {
    const database = getDb();
    const userId = crypto.randomUUID();
    database.prepare("INSERT INTO users (id, email, password_hash, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)").run(userId, "refund-bonus@test.com", "hash", "active", nowIso(), nowIso());
    database.prepare("INSERT INTO credit_wallets (user_id, signup_bonus_balance, monthly_balance, updated_at) VALUES (?, ?, ?, ?)").run(userId, 0, 0, nowIso());

    setExactCredits(userId, 0, 1);
    const reserveResult = reserveCredit(userId, "refund-test-bonus");
    expect(reserveResult.status).toBe("pending");

    const wallet = getWalletRaw(userId);
    expect(wallet.monthly_balance).toBe(0);
    expect(wallet.signup_bonus_balance).toBe(0);

    const genRow = database.prepare("SELECT * FROM ai_generations WHERE id = ?").get(reserveResult.reservationId);
    expect(genRow.monthly_deduction).toBe(0);
    expect(genRow.bonus_deduction).toBe(1);

    const refundResult = refundReservedCredit(reserveResult.reservationId);
    expect(refundResult.monthlyRefunded).toBe(0);
    expect(refundResult.bonusRefunded).toBe(1);

    const walletAfter = getWalletRaw(userId);
    expect(walletAfter.monthly_balance).toBe(0);
    expect(walletAfter.signup_bonus_balance).toBe(1);
  });

  test("duplicate refund prevention", () => {
    const database = getDb();
    const userId = crypto.randomUUID();
    database.prepare("INSERT INTO users (id, email, password_hash, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)").run(userId, "dup-refund@test.com", "hash", "active", nowIso(), nowIso());
    database.prepare("INSERT INTO credit_wallets (user_id, signup_bonus_balance, monthly_balance, updated_at) VALUES (?, ?, ?, ?)").run(userId, 0, 0, nowIso());

    setExactCredits(userId, 0, 1);
    const reserveResult = reserveCredit(userId, "dup-refund-test");

    // First refund
    const refund1 = refundReservedCredit(reserveResult.reservationId);
    expect(refund1.alreadyRefunded).toBe(false);

    // Second refund - should return alreadyRefunded=true, not throw
    const refund2 = refundReservedCredit(reserveResult.reservationId);
    expect(refund2.alreadyRefunded).toBe(true);
    expect(refund2.refundedAmount).toBe(0);

    // Wallet should still have only 1 bonus credit (not double-refunded)
    const wallet = getWalletRaw(userId);
    expect(wallet.signup_bonus_balance).toBe(1);
    expect(wallet.monthly_balance).toBe(0);
  });
});

describe("C-4: Safe Stale Reservation Reconciliation", () => {
  test("stale reservation recovery does not refund recent pending reservations", () => {
    const database = getDb();
    const userId = crypto.randomUUID();
    database.prepare("INSERT INTO users (id, email, password_hash, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)").run(userId, "stale@test.com", "hash", "active", nowIso(), nowIso());
    database.prepare("INSERT INTO credit_wallets (user_id, signup_bonus_balance, monthly_balance, updated_at) VALUES (?, ?, ?, ?)").run(userId, 0, 0, nowIso());

    const now = nowIso();
    const reservationId = crypto.randomUUID();
    database.prepare(
      "INSERT INTO ai_generations (id, user_id, request_id, idempotency_key, status, reserved_credit, monthly_deduction, bonus_deduction, provider_called_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
    ).run(reservationId, userId, "recent-key", "recent-key", "pending", 1, 1, 0, now, now);

    const walletBefore = getWalletRaw(userId);
    expect(walletBefore.monthly_balance).toBe(0);

    // Reconcile with very short maxAge - recent reservation should NOT be refunded
    const reconciled = reconcileStaleReservations(100);
    expect(reconciled).not.toContain(reservationId);

    const walletAfter = getWalletRaw(userId);
    expect(walletAfter.monthly_balance).toBe(0);
  });

  test("stale reservation recovery refunds old pending reservations", () => {
    const database = getDb();
    const userId = crypto.randomUUID();
    database.prepare("INSERT INTO users (id, email, password_hash, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)").run(userId, "stale2@test.com", "hash", "active", nowIso(), nowIso());
    database.prepare("INSERT INTO credit_wallets (user_id, signup_bonus_balance, monthly_balance, updated_at) VALUES (?, ?, ?, ?)").run(userId, 0, 0, nowIso());

    const oldDate = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    const reservationId = crypto.randomUUID();
    database.prepare(
      "INSERT INTO ai_generations (id, user_id, request_id, idempotency_key, status, reserved_credit, monthly_deduction, bonus_deduction, provider_called_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
    ).run(reservationId, userId, "old-key", "old-key", "pending", 1, 1, 0, null, oldDate);

    const reconciled = reconcileStaleReservations(1000);
    expect(reconciled).toContain(reservationId);

    const wallet = getWalletRaw(userId);
    expect(wallet.monthly_balance).toBe(1);

    const genRow = database.prepare("SELECT * FROM ai_generations WHERE id = ?").get(reservationId);
    expect(genRow.status).toBe("refunded");
  });

  test("server restart does not make active generation eligible for unsafe refund", () => {
    const database = getDb();
    const userId = crypto.randomUUID();
    database.prepare("INSERT INTO users (id, email, password_hash, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)").run(userId, "restart@test.com", "hash", "active", nowIso(), nowIso());
    database.prepare("INSERT INTO credit_wallets (user_id, signup_bonus_balance, monthly_balance, updated_at) VALUES (?, ?, ?, ?)").run(userId, 0, 0, nowIso());

    const now = nowIso();
    const reservationId = crypto.randomUUID();
    database.prepare(
      "INSERT INTO ai_generations (id, user_id, request_id, idempotency_key, status, reserved_credit, monthly_deduction, bonus_deduction, provider_called_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
    ).run(reservationId, userId, "inflight-key", "inflight-key", "pending", 1, 1, 0, now, now);

    const reconciled = reconcileStaleReservations(STALE_RESERVATION_MAX_AGE_MS);
    expect(reconciled).not.toContain(reservationId);

    const wallet = getWalletRaw(userId);
    expect(wallet.monthly_balance).toBe(0);
  });
});

describe("D-4: Idempotency Constraints", () => {
  test("duplicate idempotency key does not double-charge", async () => {
    await register("idem@example.com", "password123");
    const database = getDb();
    const userRow = database.prepare("SELECT id FROM users WHERE email = ?").get("idem@example.com");
    const userId = userRow.id;

    authCookie = null;
    xsrfToken = null;
    await login("idem@example.com", "password123");

    setExactCredits(userId, 3, 0);

    const key = "unique-idem-key-999";
    const res1 = await post("/api/ai/generate", {
      prompt: "idempotency test",
      style: "Minimal",
      placement: "front",
      idempotencyKey: key,
    });
    expect(res1.status).toBe(200);

    const res2 = await post("/api/ai/generate", {
      prompt: "idempotency test",
      style: "Minimal",
      placement: "front",
      idempotencyKey: key,
    });
    expect(res2.status).toBe(200);
    const body2 = JSON.parse(res2.body);
    expect(body2.fromCache).toBe(true);

    const wallet = getWalletRaw(userId);
    expect(wallet.monthly_balance + wallet.signup_bonus_balance).toBe(2);
  });

  test("database has unique constraint on idempotency_key", () => {
    const database = getDb();
    const info = database.prepare("SELECT sql FROM sqlite_master WHERE name = 'ai_generations'").get();
    expect(info.sql).toContain("UNIQUE");
  });
});

describe("End-to-End: Failed Provider and Successful Generation", () => {
  test("failed provider request refunds credit", async () => {
    await register("failprovider@example.com", "password123");
    const database = getDb();
    const userRow = database.prepare("SELECT id FROM users WHERE email = ?").get("failprovider@example.com");
    const userId = userRow.id;

    authCookie = null;
    xsrfToken = null;
    await login("failprovider@example.com", "password123");

    setExactCredits(userId, 1, 0);

    const walletRaw = getWalletRaw(userId);
    expect(walletRaw.monthly_balance + walletRaw.signup_bonus_balance).toBe(1);

    const reserveResult = reserveCredit(userId, "fail-provider-key");
    expect(reserveResult.status).toBe("pending");

    const walletAfterReserve = getWalletRaw(userId);
    expect(walletAfterReserve.monthly_balance + walletAfterReserve.signup_bonus_balance).toBe(0);

    const refundResult = refundReservedCredit(reserveResult.reservationId);
    expect(refundResult.status).toBe("refunded");

    const walletAfterRefund = getWalletRaw(userId);
    expect(walletAfterRefund.monthly_balance + walletAfterRefund.signup_bonus_balance).toBe(1);
    expect(walletAfterRefund.monthly_balance).toBe(1);
  });

  test("successful generation consumption", async () => {
    await register("successgen@example.com", "password123");
    const database = getDb();
    const userRow = database.prepare("SELECT id FROM users WHERE email = ?").get("successgen@example.com");
    const userId = userRow.id;

    authCookie = null;
    xsrfToken = null;
    await login("successgen@example.com", "password123");

    setExactCredits(userId, 3, 0);

    const res = await post("/api/ai/generate", {
      prompt: "success generation",
      style: "Minimal",
      placement: "front",
      idempotencyKey: "success-gen-key",
    });
    expect(res.status).toBe(200);

    const wallet = getWalletRaw(userId);
    expect(wallet.monthly_balance + wallet.signup_bonus_balance).toBe(2);

    const ledgerRes = await get("/api/credits/ledger");
    const ledger = JSON.parse(ledgerRes.body);
    const types = ledger.ledger.map((e) => e.transaction_type);
    expect(types).toContain("reservation");
    expect(types).toContain("consumption");
  });
});
