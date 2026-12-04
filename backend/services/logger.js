// Simple structured logger for generation events
// No external dependencies, safe for production

const isDev = process.env.NODE_ENV !== "production";

function sanitizePrompt(prompt) {
  if (!prompt || typeof prompt !== "string") return "[invalid]";
  // Truncate and mask potentially sensitive content
  const maxLen = 100;
  return prompt.length > maxLen ? prompt.slice(0, maxLen) + "..." : prompt;
}

function safeLog(level, event, data) {
  const logEntry = {
    timestamp: new Date().toISOString(),
    level,
    event,
    ...data,
  };
  // Remove any sensitive fields that might have slipped through
  const { prompt, password, token, secret, key, ...safeData } = logEntry;
  const output = JSON.stringify(safeData);
  if (level === "error" || level === "warn") {
    console.error(output);
  } else if (isDev || level === "info") {
    console.log(output);
  }
}

function logGenerationStarted(reservationId, userId, prompt, style, placement, seed) {
  safeLog("info", "generation_started", {
    reservationId,
    userId,
    prompt: sanitizePrompt(prompt),
    style,
    placement,
    seed: seed !== undefined ? seed : null,
  });
}

function logCreditReserved(reservationId, userId, monthlyDeduction, bonusDeduction) {
  safeLog("info", "credit_reserved", {
    reservationId,
    userId,
    monthlyDeduction,
    bonusDeduction,
  });
}

function logProviderRequestStarted(reservationId, userId, model) {
  safeLog("info", "provider_request_started", {
    reservationId,
    userId,
    model,
  });
}

function logProviderRequestSucceeded(reservationId, userId, durationMs, contentType, sizeBytes) {
  safeLog("info", "provider_request_succeeded", {
    reservationId,
    userId,
    durationMs,
    contentType,
    sizeBytes,
  });
}

function logProviderRequestFailed(reservationId, userId, error, status, durationMs) {
  safeLog("error", "provider_request_failed", {
    reservationId,
    userId,
    error: error?.message || String(error),
    status: error?.status || status,
    durationMs,
  });
}

function logCreditConsumed(reservationId, userId, monthlyDeduction, bonusDeduction) {
  safeLog("info", "credit_consumed", {
    reservationId,
    userId,
    monthlyDeduction,
    bonusDeduction,
  });
}

function logCreditRefunded(reservationId, userId, amount, monthlyRefunded, bonusRefunded, reason) {
  safeLog("info", "credit_refunded", {
    reservationId,
    userId,
    amount,
    monthlyRefunded,
    bonusRefunded,
    reason,
  });
}

function logReconciliationFailure(reservationId, userId, error) {
  safeLog("error", "reconciliation_failed", {
    reservationId,
    userId,
    error: error?.message || String(error),
  });
}

function logProviderSucceededCreditPending(reservationId, userId, error) {
  safeLog("error", "provider_succeeded_credit_pending", {
    reservationId,
    userId,
    error: error?.message || String(error),
  });
}

module.exports = {
  logGenerationStarted,
  logCreditReserved,
  logProviderRequestStarted,
  logProviderRequestSucceeded,
  logProviderRequestFailed,
  logCreditConsumed,
  logCreditRefunded,
  logReconciliationFailure,
  logProviderSucceededCreditPending,
};