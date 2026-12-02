const crypto = require("crypto");
const bcrypt = require("bcrypt");
const jwt = require("jsonwebtoken");
const { initDb } = require("../db/init");
const { grantSignupBonus } = require("./creditService");

const SALT_ROUNDS = 12;
const JWT_SECRET = process.env.JWT_SECRET || crypto.randomBytes(32).toString("hex");
const JWT_EXPIRES_IN = "7d";
const COOKIE_NAME = "drawme_session";
const IS_PROD = process.env.NODE_ENV === "production";

let db = null;

function getDb() {
  if (!db) {
    db = initDb();
  }
  return db;
}

function normalizeEmail(email) {
  return email.trim().toLowerCase();
}

function generateId() {
  return crypto.randomUUID();
}

function nowIso() {
  return new Date().toISOString();
}

function makeSessionCookie(token) {
  const secure = IS_PROD;
  return `${COOKIE_NAME}=${token}; HttpOnly; Path=/; Max-Age=${7 * 24 * 60 * 60}; SameSite=Lax${secure ? "; Secure" : ""}`;
}

function clearSessionCookie() {
  return `${COOKIE_NAME}=; HttpOnly; Path=/; Max-Age=0; SameSite=Lax${IS_PROD ? "; Secure" : ""}`;
}

function makeXsrfToken() {
  return crypto.randomBytes(16).toString("hex");
}

function makeXsrfCookie(token) {
  const secure = IS_PROD;
  return `XSRF-TOKEN=${token}; Path=/; SameSite=Lax${secure ? "; Secure" : ""}`;
}

async function hashPassword(password) {
  return bcrypt.hash(password, SALT_ROUNDS);
}

async function verifyPassword(plain, hash) {
  return bcrypt.compare(plain, hash);
}

function signToken(userId) {
  return jwt.sign({ userId }, JWT_SECRET, { expiresIn: JWT_EXPIRES_IN, subject: userId });
}

function verifyToken(token) {
  return jwt.verify(token, JWT_SECRET);
}

async function register({ email, password }) {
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

  // Grant signup bonus credits
  grantSignupBonus(id, database);

  const token = signToken(id);
  const xsrfToken = makeXsrfToken();

  return { userId: id, email: normalizedEmail, token, xsrfToken };
}

async function login({ email, password }) {
  const normalizedEmail = normalizeEmail(email);
  if (!normalizedEmail || !password) {
    throw { status: 400, message: "Email and password are required." };
  }

  const database = getDb();
  const user = database.prepare("SELECT * FROM users WHERE email = ?").get(normalizedEmail);
  if (!user) {
    // Don't reveal whether email exists
    throw { status: 401, message: "Invalid email or password." };
  }

  if (user.status !== "active") {
    throw { status: 401, message: "Account is not active." };
  }

  const valid = await verifyPassword(password, user.password_hash);
  if (!valid) {
    throw { status: 401, message: "Invalid email or password." };
  }

  // Update last login
  const now = nowIso();
  database.prepare("UPDATE users SET last_login_at = ?, updated_at = ? WHERE id = ?").run(now, now, user.id);

  const token = signToken(user.id);
  const xsrfToken = makeXsrfToken();

  return { userId: user.id, email: user.email, token, xsrfToken };
}

function logout() {
  // Client clears cookie on logout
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

function authenticateToken(req, res, next) {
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
    req.userId = payload.userId;
    req.user = { userId: payload.userId };
    next();
  } catch (err) {
    return res.status(401).json({ error: "Authentication required." });
  }
}

function authenticateTokenSync(req) {
  const cookieHeader = req.headers.cookie || "";
  const cookies = Object.fromEntries(
    cookieHeader.split(";").map((c) => {
      const [key, ...valParts] = c.trim().split("=");
      return [key.trim(), valParts.join("=")];
    })
  );

  const token = cookies[COOKIE_NAME];
  if (!token) {
    throw { status: 401, message: "Authentication required." };
  }

  const payload = verifyToken(token);
  return { userId: payload.userId };
}

function validateXsrf(req, res, next) {
  // Only enforce on state-changing methods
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
};
