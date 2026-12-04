const express = require("express");
const rateLimit = require("express-rate-limit");
const {
  handleGenerate,
  handleSuggestions,
} = require("../services/aiProvider");
const {
  authenticateToken,
  validateXsrf,
} = require("../services/authService");
const {
  reserveCredit,
  consumeReservedCredit,
  refundReservedCredit,
  markProviderCalled,
  getWallet,
  ensureCurrentMonthGranted,
} = require("../services/creditService");
const {
  logGenerationStarted,
  logCreditReserved,
  logProviderRequestStarted,
  logProviderRequestSucceeded,
  logProviderRequestFailed,
  logCreditConsumed,
  logCreditRefunded,
  logProviderSucceededCreditPending,
} = require("../services/logger");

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

/**
 * POST /api/ai/generate
 * Authenticated, credit-charging image generation with idempotency.
 */
router.post("/generate", authenticateToken, validateXsrf, async (req, res) => {
  let reservationId = null;
  let refunded = false;
  let providerSucceeded = false;
  const providerStartTime = Date.now();

  try {
    // Validate request body structure early
    if (!req.body || typeof req.body !== "object" || Array.isArray(req.body)) {
      return res.status(400).json({ error: "Invalid request body. Expected a JSON object." });
    }

    const { prompt, style, placement, seed, idempotencyKey } = req.body || {};

    if (!idempotencyKey || typeof idempotencyKey !== "string" || idempotencyKey.trim().length === 0) {
      return res.status(400).json({ error: "Idempotency key is required and must be a non-empty string." });
    }

    // Ensure current month's allowance is granted
    ensureCurrentMonthGranted(req.userId);

    // Reserve 1 credit atomically
    const reservation = reserveCredit(req.userId, idempotencyKey);
    reservationId = reservation.reservationId;

    // Log generation start and credit reservation
    logGenerationStarted(reservationId, req.userId, prompt, style, placement, seed);
    logCreditReserved(reservationId, req.userId, reservation.monthlyDeduction ?? 0, reservation.bonusDeduction ?? 0);

    // If already processed, return existing result
    if (reservation.status !== "pending") {
      const wallet = getWallet(req.userId);
      return res.status(200).json({
        error: null,
        message: `Generation already ${reservation.status}.`,
        fromCache: true,
        status: reservation.status,
        balance: wallet,
      });
    }

    // Mark that the provider is about to be called (for safe stale reconciliation)
    markProviderCalled(reservationId);
    logProviderRequestStarted(reservationId, req.userId, "black-forest-labs/flux.1-schnell");

    // Call the AI provider
    let result;
    try {
      result = await handleGenerate({ prompt, style, placement, seed });
      providerSucceeded = true;
      const providerDurationMs = Date.now() - providerStartTime;
      logProviderRequestSucceeded(reservationId, req.userId, providerDurationMs, result.contentType, result.buffer?.byteLength ?? 0);
    } catch (providerErr) {
      const providerDurationMs = Date.now() - providerStartTime;
      logProviderRequestFailed(reservationId, req.userId, providerErr, providerErr.status, providerDurationMs);
      // Provider error - refund the reservation
      const refundResult = await refundReservedCredit(reservationId, "provider_error");
      refunded = true;
      const status = providerErr.status || 502;
      const wallet = getWallet(req.userId);
      return res.status(status).json({
        error: providerErr.message || "Image generation failed.",
        retryAfter: providerErr.retryAfter || null,
        refunded: true,
        alreadyRefunded: !!refundResult.alreadyRefunded,
        balance: wallet,
      });
    }

    // Provider succeeded - now consume the reserved credit
    // If consume fails, we keep the generation in a recoverable state
    try {
      await consumeReservedCredit(reservationId, "succeeded");
      logCreditConsumed(reservationId, req.userId, 0, 0); // deductions tracked in consumeReservedCredit
    } catch (consumeErr) {
      // CRITICAL: Provider succeeded but credit consumption failed
      // Do NOT refund automatically - the image was generated
      // Mark generation as needing manual reconciliation
      const database = require("../services/creditService").getDb();
      const now = new Date().toISOString();
      database
        .prepare(
          "UPDATE ai_generations SET status = 'provider_succeeded_credit_pending', completed_at = ? WHERE id = ?"
        )
        .run(now, reservationId);

      logProviderSucceededCreditPending(reservationId, req.userId, consumeErr);

      // Return the image but indicate credit state needs reconciliation
      const wallet = getWallet(req.userId);
      res.set("Content-Type", result.contentType);
      res.set("Cache-Control", "private, max-age=3600");
      res.set("X-Generation-Status", "provider_succeeded_credit_pending");
      res.set("X-Credits-Remaining", String(wallet.totalAvailable));
      res.send(result.buffer);
      return;
    }

    // Full success - credit consumed
    const wallet = getWallet(req.userId);

    // Return the image buffer plus metadata
    res.set("Content-Type", result.contentType);
    res.set("Cache-Control", "private, max-age=3600");
    res.set("X-Generation-Status", "succeeded");
    res.set("X-Credits-Remaining", String(wallet.totalAvailable));
    res.send(result.buffer);
  } catch (err) {
    // Ensure refund on any unexpected error (only if provider didn't succeed)
    if (reservationId && !refunded && !providerSucceeded) {
      try {
        await refundReservedCredit(reservationId, "unexpected_error");
        refunded = true;
      } catch {
        // Refund may have already happened
      }
    }
    const status = err.status || 502;
    res.status(status).json({ error: err.message || "Image generation failed.", refunded: !!refunded });
  }
});

/**
 * POST /api/ai/suggestions
 * Authenticated, no credit charge.
 */
router.post("/suggestions", authenticateToken, validateXsrf, async (req, res) => {
  try {
    const { instruction, objectType, dimensions, side } = req.body || {};
    const result = await handleSuggestions({ instruction, objectType, dimensions, side });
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
