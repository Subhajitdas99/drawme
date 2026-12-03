const express = require("express");
const rateLimit = require("express-rate-limit");
const crypto = require("crypto");
const {
  register,
  login,
  logout,
  getMe,
  authenticateToken,
  validateXsrf,
  makeSessionCookie,
  clearSessionCookie,
  makeXsrfCookie,
} = require("../services/authService");

const router = express.Router();
router.use(express.json({ limit: "100kb" }));

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: process.env.NODE_ENV === "test" ? 1000 : 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many attempts. Please try again later." },
});

router.use(authLimiter);

router.post("/register", async (req, res) => {
  try {
    const { email, password } = req.body || {};
    const result = await register({ email, password });
    const xsrfToken = crypto.randomBytes(16).toString("hex");
    const loginResult = await login({ email: result.email, password, req });
    res.set("Set-Cookie", [makeXsrfCookie(loginResult.xsrfToken), makeSessionCookie(loginResult.token)]);
    res.status(201).json({
      user: { id: result.userId, email: result.email },
      message: "Registration successful. Welcome credits granted.",
    });
  } catch (err) {
    const status = err.status || 500;
    res.status(status).json({ error: err.message || "Registration failed." });
  }
});

router.post("/login", async (req, res) => {
  try {
    const { email, password } = req.body || {};
    const result = await login({ email, password, req });
    res.set("Set-Cookie", [makeXsrfCookie(result.xsrfToken), makeSessionCookie(result.token)]);
    res.json({
      user: { id: result.userId, email: result.email },
      message: "Login successful.",
    });
  } catch (err) {
    const status = err.status || 500;
    res.status(status).json({ error: err.message || "Login failed." });
  }
});

router.post("/logout", authenticateToken, validateXsrf, async (req, res) => {
  try {
    await logout(req.sessionJti);
  } catch {
  }
  res.set("Set-Cookie", [clearSessionCookie(), makeXsrfCookie("")]);
  res.json({ ok: true, message: "Logged out." });
});

router.get("/me", authenticateToken, async (req, res) => {
  try {
    const user = await getMe(req.userId);
    res.json({ user });
  } catch (err) {
    const status = err.status || 500;
    res.status(status).json({ error: err.message || "Failed to get user." });
  }
});

module.exports = router;