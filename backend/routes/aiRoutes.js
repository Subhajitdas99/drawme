const express = require("express");
const rateLimit = require("express-rate-limit");
const { handleGenerate, handleSuggestions } = require("../services/aiProvider");

const router = express.Router();
router.use(express.json({ limit: "100kb" }));

const apiLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many requests. Please try again later." },
});

router.use(apiLimiter);

router.post("/generate", async (req, res) => {
  try {
    const { buffer, contentType } = await handleGenerate(req.body);
    res.set("Content-Type", contentType);
    res.set("Cache-Control", "private, max-age=3600");
    res.send(buffer);
  } catch (err) {
    const status = err.status || 502;
    res.status(status).json({ error: err.message || "Image generation failed.", retryAfter: err.retryAfter || null });
  }
});

router.post("/suggestions", async (req, res) => {
  try {
    const result = await handleSuggestions(req.body);
    res.json({ suggestions: result.text });
  } catch (err) {
    const status = err.status || 502;
    res.status(status).json({ error: err.message || "Suggestions request failed.", retryAfter: err.retryAfter || null });
  }
});

router.get("/health", async (_req, res) => {
  res.json({ status: "ok", provider: "pollinations" });
});

module.exports = router;
