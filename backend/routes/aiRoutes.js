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

  try {
    const { prompt, style, placement, seed, idempotencyKey } = req.body || {};

    if (!idempotencyKey) {
      return res.status(400).json({ error: "Idempotency key is required." });
    }

    // Ensure current month's allowance is granted
    ensureCurrentMonthGranted(req.userId);

    // Reserve 1 credit atomically
    const reservation = reserveCredit(req.userId, idempotencyKey);
    reservationId = reservation.reservationId;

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

    // Call the AI provider
    let result;
    try {
      result = await handleGenerate({ prompt, style, placement, seed });
    } catch (providerErr) {
      // Provider error - refund the reservation
      const refundResult = await refundReservedCredit(reservationId);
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

    // Success - consume the reserved credit
    await consumeReservedCredit(reservationId, "succeeded");
    const wallet = getWallet(req.userId);

    // Return the image buffer plus metadata
    res.set("Content-Type", result.contentType);
    res.set("Cache-Control", "private, max-age=3600");
    res.set("X-Generation-Status", "succeeded");
    res.set("X-Credits-Remaining", String(wallet.totalAvailable));
    res.send(result.buffer);
  } catch (err) {
    // Ensure refund on any unexpected error
    if (reservationId && !refunded) {
      try {
        await refundReservedCredit(reservationId);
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
