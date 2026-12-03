const crypto = require("crypto");
const bcrypt = require("bcrypt");
const jwt = require("jsonwebtoken");
const { initDb } = require("../db/init");
const { grantSignupBonus } = require("./creditService");

const SALT_ROUNDS = 12;
const IS_PROD = process.env.NODE_ENV === "production";
const COOKIE_NAME = "drawme_session";
const SESSION_LIFETIME_MS = 24 * 60 * 60 * 1000;
const JWT_EXPIRES_IN = "24h";

const FAILED_LOGIN_MAX_ATTEMPTS_PER_IP = 5;
const FAILED_LOGIN_BASE_LOCKOUT_MS = 15 * 60 * 1000;
const FAILED_LOGIN_MAX_LOCKOUT_MS = 24 * 60 * 60 * 1000;
const ACCOUNT_RISK_THRESHOLD = 50;
const ACCOUNT_RISK_MIN_DISTINCT_IPS = 5;

let db = null;

function getDb() {
  if (!db) {
    db = initDb();
  }
  return db;
}

function getJwtSecret() {
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    throw new Error("JWT_SECRET environment variable is required but not set.");
  }
  if (secret.length < 32) {
    throw new Error("JWT_SECRET must be at least 32 characters long.");
  }
  if (IS_PROD && secret === "your-super-secret-jwt-key-change-in-production") {
    throw new Error("Default JWT_SECRET detected. Set a strong random secret in production.");
  }
  return secret;
}

const JWT_SECRET = getJwtSecret();

function normalizeEmail(email) {
  return email.trim().toLowerCase();
}

function generateId() {
  return crypto.randomUUID();
}

function generateJti() {
  return crypto.randomBytes(16).toString("hex");
}

function nowIso() {
  return new Date().toISOString();
}

function addMs(ms) {
  return new Date(Date.now() + ms).toISOString();
}

function hashIp(ip) {
  if (!ip) return "unknown";
  return crypto.createHash("sha256").update(ip).digest("hex").substring(0, 32);
}

function calculateLockoutMs(attemptCount) {
  if (attemptCount < FAILED_LOGIN_MAX_ATTEMPTS_PER_IP) return 0;
  const tier = Math.floor((attemptCount - FAILED_LOGIN_MAX_ATTEMPTS_PER_IP) / 5);
  const multiplier = Math.min(Math.pow(4, tier), 96);
  return Math.min(FAILED_LOGIN_BASE_LOCKOUT_MS * multiplier, FAILED_LOGIN_MAX_LOCKOUT_MS);
}

function calculateRiskScore(totalFailures, distinctIps) {
  if (distinctIps < ACCOUNT_RISK_MIN_DISTINCT_IPS) return 0;
  return Math.min(totalFailures * distinctIps, 10000);
}

function makeSessionCookie(token) {
  const secure = IS_PROD;
  const maxAge = Math.floor(SESSION_LIFETIME_MS / 1000);
  return `${COOKIE_NAME}=${token}; HttpOnly; Path=/; Max-Age=${maxAge}; SameSite=Lax${secure ? "; Secure" : ""}`;
}

function clearSessionCookie() {
  return `${COOKIE_NAME}=; HttpOnly; Path=/; Max-Age=0; SameSite=Lax${IS_PROD ? "; Secure" : ""}`;
}

function makeXsrfToken() {
  return crypto.randomBytes(16).toString("hex");
}

function makeXsrfCookie(token) {
  const secure = IS_PROD;
  const maxAge = Math.floor(SESSION_LIFETIME_MS / 1000);
  return `XSRF-TOKEN=${token}; Path=/; Max-Age=${maxAge}; SameSite=Lax${secure ? "; Secure" : ""}`;
}

async function hashPassword(password) {
  return bcrypt.hash(password, SALT_ROUNDS);
}

async function verifyPassword(plain, hash) {
  return bcrypt.compare(plain, hash);
}

function signToken(userId, jti) {
  return jwt.sign({ userId, jti }, JWT_SECRET, { expiresIn: JWT_EXPIRES_IN, subject: userId });
}

function verifyToken(token) {
  return jwt.verify(token, JWT_SECRET);
}

async function createSession(userId, req, expiresAt) {
  const database = getDb();
  const jti = generateJti();
  const now = nowIso();
  const sessionId = generateId();
  const userAgent = req?.headers?.["user-agent"] || null;
  const ipHash = hashIp(req?.ip || req?.socket?.remoteAddress || null);

  database
    .prepare(
      "INSERT INTO sessions (id, user_id, jti, user_agent, ip_hash, created_at, expires_at, last_used_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
    )
    .run(sessionId, userId, jti, userAgent, ipHash, now, expiresAt, now);

  return { sessionId, jti, expiresAt };
}

async function revokeSession(jti) {
  const database = getDb();
  const now = nowIso();
  database.prepare("UPDATE sessions SET revoked_at = ? WHERE jti = ? AND revoked_at IS NULL").run(now, jti);
}

async function revokeAllUserSessions(userId, exceptJti = null) {
  const database = getDb();
  const now = nowIso();
  if (exceptJti) {
    database.prepare("UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND jti != ? AND revoked_at IS NULL").run(now, userId, exceptJti);
  } else {
    database.prepare("UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL").run(now, userId);
  }
}

async function validateSession(jti) {
  const database = getDb();
  const session = database
    .prepare("SELECT * FROM sessions WHERE jti = ? AND revoked_at IS NULL AND expires_at > ?")
    .get(jti, nowIso());

  if (!session) {
    return null;
  }

  database.prepare("UPDATE sessions SET last_used_at = ? WHERE jti = ?").run(nowIso(), jti);
  return session;
}

async function cleanupExpiredSessions() {
  const database = getDb();
  const now = nowIso();
  database.prepare("DELETE FROM sessions WHERE expires_at <= ? OR revoked_at IS NOT NULL").run(now);
}

async function recordFailedLogin(email, ip) {
  const database = getDb();
  const normalizedEmail = normalizeEmail(email);
  const ipHash = hashIp(ip);
  const now = nowIso();

  return database.transaction(() => {
    const existing = database
      .prepare("SELECT * FROM failed_login_attempts WHERE email = ? AND ip_hash = ?")
      .get(normalizedEmail, ipHash);

    let newCount;
    let lockedUntil = null;

    if (existing) {
      newCount = existing.attempt_count + 1;
      lockedUntil = calculateLockoutMs(newCount);
      if (lockedUntil === 0) lockedUntil = null;
      else lockedUntil = addMs(lockedUntil);

      database
        .prepare(
          "UPDATE failed_login_attempts SET attempt_count = ?, locked_until = ?, last_attempt_at = ? WHERE email = ? AND ip_hash = ?"
        )
        .run(newCount, lockedUntil, now, normalizedEmail, ipHash);
    } else {
      newCount = 1;
      database
        .prepare(
          "INSERT INTO failed_login_attempts (id, email, ip_hash, attempt_count, locked_until, last_attempt_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)"
        )
        .run(generateId(), normalizedEmail, ipHash, 1, null, now, now);
    }

    const riskRow = database
      .prepare("SELECT * FROM account_risk WHERE email = ?")
      .get(normalizedEmail);

    let distinctIps;
    let totalFailures;
    let riskScore;
    let globalLockedUntil = null;

    if (riskRow) {
      const ipExists = database
        .prepare("SELECT 1 FROM failed_login_attempts WHERE email = ? AND ip_hash = ?")
        .get(normalizedEmail, ipHash);

      distinctIps = ipExists ? riskRow.distinct_ips : riskRow.distinct_ips + 1;
      totalFailures = riskRow.total_failures + 1;
      riskScore = calculateRiskScore(totalFailures, distinctIps);

      if (riskScore >= ACCOUNT_RISK_THRESHOLD && distinctIps >= ACCOUNT_RISK_MIN_DISTINCT_IPS) {
        globalLockedUntil = addMs(FAILED_LOGIN_BASE_LOCKOUT_MS * 4);
      }

      database
        .prepare(
          "UPDATE account_risk SET total_failures = ?, distinct_ips = ?, risk_score = ?, global_locked_until = ?, last_updated_at = ? WHERE email = ?"
        )
        .run(totalFailures, distinctIps, riskScore, globalLockedUntil, now, normalizedEmail);
    } else {
      distinctIps = 1;
      totalFailures = 1;
      riskScore = 0;
      database
        .prepare(
          "INSERT INTO account_risk (id, email, total_failures, distinct_ips, risk_score, global_locked_until, last_updated_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
        )
        .run(generateId(), normalizedEmail, 1, 1, 0, null, now, now);
    }

    return { attemptCount: newCount, lockedUntil, riskScore, globalLockedUntil };
  })();
}

async function checkLoginLockout(email, ip) {
  const database = getDb();
  const normalizedEmail = normalizeEmail(email);
  const ipHash = hashIp(ip);
  const now = nowIso();

  const ipRow = database
    .prepare("SELECT * FROM failed_login_attempts WHERE email = ? AND ip_hash = ?")
    .get(normalizedEmail, ipHash);

  if (ipRow) {
    if (ipRow.locked_until && new Date(ipRow.locked_until) > new Date(now)) {
      return { locked: true, lockedUntil: ipRow.locked_until, scope: "ip" };
    }
    if (ipRow.locked_until && new Date(ipRow.locked_until) <= new Date(now)) {
      database
        .prepare("DELETE FROM failed_login_attempts WHERE email = ? AND ip_hash = ?")
        .run(normalizedEmail, ipHash);
    }
  }

  const riskRow = database
    .prepare("SELECT * FROM account_risk WHERE email = ?")
    .get(normalizedEmail);

  if (riskRow && riskRow.global_locked_until && new Date(riskRow.global_locked_until) > new Date(now)) {
    return { locked: true, lockedUntil: riskRow.global_locked_until, scope: "account" };
  }

  if (riskRow && riskRow.global_locked_until && new Date(riskRow.global_locked_until) <= new Date(now)) {
    database
      .prepare("UPDATE account_risk SET global_locked_until = NULL WHERE email = ?")
      .run(normalizedEmail);
  }

  return { locked: false };
}

async function clearFailedLoginsForIp(email, ip) {
  const database = getDb();
  const normalizedEmail = normalizeEmail(email);
  const ipHash = hashIp(ip);

  const attemptRow = database
    .prepare("SELECT attempt_count FROM failed_login_attempts WHERE email = ? AND ip_hash = ?")
    .get(normalizedEmail, ipHash);

  const clearedAttempts = attemptRow?.attempt_count || 0;

  database
    .prepare("DELETE FROM failed_login_attempts WHERE email = ? AND ip_hash = ?")
    .run(normalizedEmail, ipHash);

  const riskRow = database
    .prepare("SELECT * FROM account_risk WHERE email = ?")
    .get(normalizedEmail);

  if (riskRow) {
    const remainingIps = database
      .prepare("SELECT COUNT(DISTINCT ip_hash) as cnt FROM failed_login_attempts WHERE email = ?")
      .get(normalizedEmail);

    const distinctIps = remainingIps?.cnt || 0;
    const totalFailures = Math.max(0, riskRow.total_failures - clearedAttempts);
    const riskScore = calculateRiskScore(totalFailures, distinctIps);

    database
      .prepare(
        "UPDATE account_risk SET total_failures = ?, distinct_ips = ?, risk_score = ?, global_locked_until = NULL, last_updated_at = ? WHERE email = ?"
      )
      .run(totalFailures, distinctIps, riskScore, nowIso(), normalizedEmail);

    if (totalFailures === 0) {
      database.prepare("DELETE FROM account_risk WHERE email = ?").run(normalizedEmail);
    }
  }
}

async function register({ email, password }) {
  try {
    const normalizedEmail = normalizeEmail(email);
    if (!normalizedEmail || !password) {
      throw { status: 400, message: "Email and password are required." };
    }
    if (password.length < 8) {
      throw { status: 400, message: "Password must be at least 8 characters." };
    }
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(normalizedEmail)) {
      throw { status: 400, message: "Invalid email address." };
    }

    const database = getDb();
    const existing = database.prepare("SELECT id FROM users WHERE email = ?").get(normalizedEmail);
    if (existing) {
      throw { status: 409, message: "An account with this email already exists." };
    }

    const id = generateId();
    const passwordHash = await hashPassword(password);
    const now = nowIso();

    const insert = database.prepare(
      "INSERT INTO users (id, email, password_hash, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)"
    );
    insert.run(id, normalizedEmail, passwordHash, "active", now, now);

    grantSignupBonus(id, database);

    return { userId: id, email: normalizedEmail };
  } catch (err) {
    if (err.status) throw err;
    throw { status: 500, message: "Registration failed." };
  }
}

async function login({ email, password, req }) {
  try {
    const normalizedEmail = normalizeEmail(email);
    if (!normalizedEmail || !password) {
      throw { status: 400, message: "Email and password are required." };
    }

    const lockout = await checkLoginLockout(normalizedEmail, req?.ip);
    if (lockout.locked) {
      throw { status: 429, message: "Too many failed attempts. Please try again later." };
    }

    const database = getDb();
    const user = database.prepare("SELECT * FROM users WHERE email = ?").get(normalizedEmail);
    if (!user) {
      await recordFailedLogin(normalizedEmail, req?.ip);
      throw { status: 401, message: "Invalid email or password." };
    }

    if (user.status !== "active") {
      await recordFailedLogin(normalizedEmail, req?.ip);
      throw { status: 401, message: "Account is not active." };
    }

    const valid = await verifyPassword(password, user.password_hash);
    if (!valid) {
      await recordFailedLogin(normalizedEmail, req?.ip);
      throw { status: 401, message: "Invalid email or password." };
    }

    await clearFailedLoginsForIp(normalizedEmail, req?.ip);

    const now = nowIso();
    const ipHash = hashIp(req?.ip || req?.socket?.remoteAddress || null);
    database.prepare("UPDATE users SET last_login_at = ?, updated_at = ?, last_login_ip_hash = ? WHERE id = ?").run(now, now, ipHash, user.id);

    const expiresAt = addMs(SESSION_LIFETIME_MS);
    const { sessionId, jti } = await createSession(user.id, req, expiresAt);

    const token = signToken(user.id, jti);
    const xsrfToken = makeXsrfToken();

    return { userId: user.id, email: user.email, token, xsrfToken, sessionId, expiresAt };
  } catch (err) {
    if (err.status) throw err;
    throw { status: 500, message: "Login failed." };
  }
}

async function logout(jti) {
  if (jti) {
    await revokeSession(jti);
  }
  return { ok: true };
}

async function getMe(userId) {
  const database = getDb();
  const user = database.prepare("SELECT id, email, status, created_at, last_login_at FROM users WHERE id = ?").get(userId);
  if (!user) {
    throw { status: 404, message: "User not found." };
  }
  return { id: user.id, email: user.email, status: user.status, createdAt: user.created_at, lastLoginAt: user.last_login_at };
}

async function authenticateToken(req, res, next) {
  try {
    const cookieHeader = req.headers.cookie || "";
    const cookies = Object.fromEntries(
      cookieHeader.split(";").map((c) => {
        const [key, ...valParts] = c.trim().split("=");
        return [key.trim(), valParts.join("=")];
      })
    );

    const token = cookies[COOKIE_NAME];
    if (!token) {
      return res.status(401).json({ error: "Authentication required." });
    }

    const payload = verifyToken(token);
    const jti = payload.jti;

    if (!jti) {
      return res.status(401).json({ error: "Authentication required." });
    }

    const session = await validateSession(jti);
    if (!session) {
      return res.status(401).json({ error: "Session expired or revoked." });
    }
    req.userId = payload.userId;
    req.user = { userId: payload.userId };
    req.sessionJti = jti;
    next();
  } catch (err) {
    return res.status(401).json({ error: "Authentication required." });
  }
}

function validateXsrf(req, res, next) {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method)) {
    return next();
  }

  const cookieHeader = req.headers.cookie || "";
  const cookies = Object.fromEntries(
    cookieHeader.split(";").map((c) => {
      const [key, ...valParts] = c.trim().split("=");
      return [key.trim(), valParts.join("=")];
    })
  );

  const xsrfCookie = cookies["XSRF-TOKEN"];
  const xsrfHeader = req.headers["x-xsrf-token"];

  if (!xsrfCookie || !xsrfHeader || xsrfCookie !== xsrfHeader) {
    return res.status(403).json({ error: "CSRF token mismatch." });
  }

  next();
}

module.exports = {
  register,
  login,
  logout,
  getMe,
  authenticateToken,
  validateXsrf,
  makeSessionCookie,
  clearSessionCookie,
  makeXsrfCookie,
  getDb,
  SALT_ROUNDS,
  JWT_SECRET,
  SESSION_LIFETIME_MS,
  cleanupExpiredSessions,
  revokeAllUserSessions,
  validateSession,
  recordFailedLogin,
  checkLoginLockout,
  clearFailedLoginsForIp,
  calculateLockoutMs,
  calculateRiskScore,
};