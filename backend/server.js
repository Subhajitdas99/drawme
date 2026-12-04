require("dotenv").config();

const express = require("express");
const cors = require("cors");
const cookieParser = require("cookie-parser");
const aiRoutes = require("./routes/aiRoutes");
const authRoutes = require("./routes/authRoutes");
const creditRoutes = require("./routes/creditRoutes");

function validateEnv() {
  const isProd = process.env.NODE_ENV === "production";
  const requiredVars = ["JWT_SECRET"];
  const missing = requiredVars.filter((v) => !process.env[v]);

  if (missing.length > 0) {
    console.error(`[FATAL] Missing required environment variables: ${missing.join(", ")}`);
    process.exit(1);
  }

  if (process.env.JWT_SECRET && process.env.JWT_SECRET.length < 32) {
    console.error("[FATAL] JWT_SECRET must be at least 32 characters long.");
    process.exit(1);
  }

  // Pollinations API key validation
  const pollinationsKey = process.env.POLLINATIONS_API_KEY;
  if (isProd) {
    if (!pollinationsKey) {
      console.error("[FATAL] POLLINATIONS_API_KEY is required in production.");
      process.exit(1);
    }
    if (pollinationsKey === "test-key") {
      console.error("[FATAL] Test POLLINATIONS_API_KEY detected in production. Set a valid production key.");
      process.exit(1);
    }
  } else if (!pollinationsKey) {
    // Development: warn but don't fail (test mode uses mock)
    console.warn("[WARN] POLLINATIONS_API_KEY not set. AI generation will use mock mode. Set POLLINATIONS_API_KEY for real API calls.");
  }

  if (isProd) {
    if (!process.env.FRONTEND_URL) {
      console.error("[FATAL] FRONTEND_URL is required in production.");
      process.exit(1);
    }
    if (process.env.JWT_SECRET === "your-super-secret-jwt-key-change-in-production") {
      console.error("[FATAL] Default JWT_SECRET detected. Set a strong random secret in production.");
      process.exit(1);
    }
  }
}

validateEnv();

const app = express();
app.set("trust proxy", false);
const PORT = process.env.PORT || 3001;
const IS_PROD = process.env.NODE_ENV === "production";
const FRONTEND_URL = process.env.FRONTEND_URL || "http://localhost:5173";

app.use(
  cors({
    origin: FRONTEND_URL,
    credentials: true,
  })
);
app.use(cookieParser());
app.use(express.json({ limit: "100kb" }));

app.use("/api/auth", authRoutes);
app.use("/api/credits", creditRoutes);
app.use("/api/ai", aiRoutes);

app.get("/api/health", (_req, res) => {
  res.json({ status: "ok", service: "drawme-backend" });
});

module.exports = app;

if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`Drawme backend listening on http://localhost:${PORT}`);
  });
}