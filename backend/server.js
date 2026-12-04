require("dotenv").config();

const express = require("express");
const cors = require("cors");
const cookieParser = require("cookie-parser");
const aiRoutes = require("./routes/aiRoutes");
const authRoutes = require("./routes/authRoutes");
const creditRoutes = require("./routes/creditRoutes");
const { logReconciliationFailure } = require("./services/logger");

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

// 404 handler for unmatched routes
app.use((_req, res) => {
  res.status(404).json({ error: "Not found" });
});

// Global error middleware - must be last
// eslint-disable-next-line no-unused-vars
app.use((err, _req, res, _next) => {
  // Log sanitized error information
  const safeError = {
    message: err?.message || "Internal server error",
    status: err?.status || 500,
    // Do not log stack traces, secrets, cookies, or internal details in production
    ...(!IS_PROD && { stack: err?.stack }),
  };
  console.error("[ERROR]", JSON.stringify(safeError));

  const status = err?.status || 500;
  const message = IS_PROD ? "Internal server error" : (err?.message || "Internal server error");
  res.status(status).json({ error: message });
});

module.exports = app;

if (require.main === module) {
  // Process crash protection - only in production bootstrap layer
  let isShuttingDown = false;

  function gracefulShutdown(signal) {
    if (isShuttingDown) return;
    isShuttingDown = true;
    console.log(`[SHUTDOWN] Received ${signal}, starting graceful shutdown...`);

    // Stop accepting new connections
    server.close(() => {
      console.log("[SHUTDOWN] HTTP server closed");
      // Close database connections if available
      const { closeDb } = require("./db/init");
      try {
        closeDb();
        console.log("[SHUTDOWN] Database connections closed");
      } catch (dbErr) {
        console.error("[SHUTDOWN] Error closing database:", dbErr.message);
      }
      process.exit(0);
    });

    // Force exit after 10 seconds
    setTimeout(() => {
      console.error("[SHUTDOWN] Force exit after timeout");
      process.exit(1);
    }, 10000);
  }

  process.on("uncaughtException", (err) => {
    console.error("[FATAL] uncaughtException:", err?.message || err);
    if (!IS_PROD) console.error(err?.stack);
    gracefulShutdown("uncaughtException");
  });

  process.on("unhandledRejection", (reason) => {
    console.error("[FATAL] unhandledRejection:", reason?.message || reason);
    if (!IS_PROD) console.error(reason?.stack);
    gracefulShutdown("unhandledRejection");
  });

  const server = app.listen(PORT, () => {
    console.log(`Drawme backend listening on http://localhost:${PORT}`);
  });
}