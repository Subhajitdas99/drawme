const crypto = require("crypto");
const { initDb, closeDb } = require("../db/init");
const {
  logCreditConsumed,
  logCreditRefunded,
} = require("./logger");

const MONTHLY_CREDITS = 3;
const SIGNUP_BONUS_CREDITS = 3;
const STALE_RESERVATION_MAX_AGE_MS = 30 * 60 * 1000;

let db = null;

function getDb() {
  if (!db) {
    db = initDb();
  }
  return db;
}

function generateId() {
  return crypto.randomUUID();
}

function nowIso() {
  return new Date().toISOString();
}

function getCurrentMonthKey() {
  const now = new Date();
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
  }).format(now);
}

function getNextRefreshDate() {
  const now = new Date();
  const kolkataFormatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const parts = kolkataFormatter.formatToParts(now);
  const year = parseInt(parts.find((p) => p.type === "year").value, 10);
  const month = parseInt(parts.find((p) => p.type === "month").value, 10);
  const nextMonth = month === 12 ? 1 : month + 1;
  const nextYear = month === 12 ? year + 1 : year;
  return new Date(Date.UTC(nextYear, nextMonth - 1, 1, 18, 30, 0, 0)).toISOString();
}

/**
 * Run a function inside an IMMEDIATE SQLite transaction.
 * Acquires a write lock upfront to prevent concurrent overspending.
 */
function immediateTransaction(database, fn) {
  database.exec("BEGIN IMMEDIATE");
  try {
    const result = fn();
    database.exec("COMMIT");
    return result;
  } catch (err) {
    try {
      database.exec("ROLLBACK");
    } catch {
    }
    throw err;
  }
}

function ensureWallet(userId, database) {
  let wallet = database
    .prepare("SELECT * FROM credit_wallets WHERE user_id = ?")
    .get(userId);
  if (!wallet) {
    const now = nowIso();
    database
      .prepare(
        "INSERT INTO credit_wallets (user_id, signup_bonus_balance, monthly_balance, updated_at) VALUES (?, ?, ?, ?)"
      )
      .run(userId, 0, 0, now);
    wallet = database
      .prepare("SELECT * FROM credit_wallets WHERE user_id = ?")
      .get(userId);
  }
  return wallet;
}

/**
 * Internal: grant signup bonus without transaction management.
 * Caller is responsible for transaction boundaries.
 */
function _grantSignupBonus(userId, database, now) {
  ensureWallet(userId, database);

  const existing = database
    .prepare(
      "SELECT id FROM credit_ledger WHERE user_id = ? AND transaction_type = 'signup_bonus'"
    )
    .get(userId);

  if (existing) {
    return 0;
  }

  const id = generateId();
  const idempotencyKey = `signup_bonus:${userId}`;

  database
    .prepare(
      "INSERT INTO credit_ledger (id, user_id, transaction_type, amount, source, reference_id, idempotency_key, description, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
    )
    .run(
      id,
      userId,
      "signup_bonus",
      SIGNUP_BONUS_CREDITS,
      "system",
      null,
      idempotencyKey,
      "Signup bonus credits",
      now
    );

  database
    .prepare(
      "UPDATE credit_wallets SET signup_bonus_balance = signup_bonus_balance + ?, updated_at = ? WHERE user_id = ?"
    )
    .run(SIGNUP_BONUS_CREDITS, now, userId);

  return SIGNUP_BONUS_CREDITS;
}

function grantSignupBonus(userId, database = null) {
  const ownDb = !database;
  if (!database) {
    database = getDb();
  }
  const now = nowIso();

  try {
    if (ownDb) {
      return immediateTransaction(database, () => _grantSignupBonus(userId, database, now));
    }
    return _grantSignupBonus(userId, database, now);
  } finally {
    if (ownDb && db) {
    }
  }
}

/**
 * Internal: grant monthly credits without transaction management.
 */
function _grantMonthlyCredits(userId, monthKey, database, now) {
  ensureWallet(userId, database);

  const existing = database
    .prepare(
      "SELECT user_id FROM monthly_grants WHERE user_id = ? AND month_key = ?"
    )
    .get(userId, monthKey);

  if (existing) {
    return 0;
  }

  const id = generateId();
  const idempotencyKey = `monthly_grant:${userId}:${monthKey}`;

  database
    .prepare(
      "INSERT INTO credit_ledger (id, user_id, transaction_type, amount, source, reference_id, idempotency_key, description, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
    )
    .run(
      id,
      userId,
      "monthly_grant",
      MONTHLY_CREDITS,
      "system",
      null,
      idempotencyKey,
      `Monthly free credits for ${monthKey}`,
      now
    );

  database
    .prepare(
      "INSERT INTO monthly_grants (user_id, month_key, granted_at) VALUES (?, ?, ?)"
    )
    .run(userId, monthKey, now);

  database
    .prepare(
      "UPDATE credit_wallets SET monthly_balance = monthly_balance + ?, updated_at = ? WHERE user_id = ?"
    )
    .run(MONTHLY_CREDITS, now, userId);

  return MONTHLY_CREDITS;
}

function grantMonthlyCredits(userId, monthKey, database = null) {
  const ownDb = !database;
  if (!database) {
    database = getDb();
  }
  const now = nowIso();

  try {
    if (ownDb) {
      return immediateTransaction(database, () => _grantMonthlyCredits(userId, monthKey, database, now));
    }
    return _grantMonthlyCredits(userId, monthKey, database, now);
  } finally {
    if (ownDb && db) {
    }
  }
}

function ensureCurrentMonthGranted(userId, database = null) {
  const ownDb = !database;
  if (!database) {
    database = getDb();
  }
  const monthKey = getCurrentMonthKey();

  try {
    if (ownDb) {
      return immediateTransaction(database, () => _grantMonthlyCredits(userId, monthKey, database, nowIso()));
    }
    _grantMonthlyCredits(userId, monthKey, database, nowIso());
    return monthKey;
  } finally {
    if (ownDb && db) {
    }
  }
}

function getWallet(userId) {
  const database = getDb();
  ensureWallet(userId, database);
  ensureCurrentMonthGranted(userId, database);

  const wallet = database
    .prepare("SELECT * FROM credit_wallets WHERE user_id = ?")
    .get(userId);
  const monthKey = getCurrentMonthKey();
  const nextRefresh = getNextRefreshDate();

  return {
    monthlyBalance: wallet.monthly_balance,
    signupBonusBalance: wallet.signup_bonus_balance,
    totalAvailable: wallet.monthly_balance + wallet.signup_bonus_balance,
    currentMonth: monthKey,
    nextRefreshDate: nextRefresh,
  };
}

function reserveCredit(userId, idempotencyKey) {
  const database = getDb();
  const now = nowIso();

  try {
    return immediateTransaction(database, () => {
      ensureWallet(userId, database);
      _grantMonthlyCredits(userId, getCurrentMonthKey(), database, now);

      const existing = database
        .prepare(
          "SELECT id, status FROM ai_generations WHERE idempotency_key = ? AND user_id = ?"
        )
        .get(idempotencyKey, userId);

      if (existing) {
        return {
          reservationId: existing.id,
          idempotencyKey,
          status: existing.status,
          fromCache: true,
        };
      }

      const wallet = database
        .prepare("SELECT * FROM credit_wallets WHERE user_id = ?")
        .get(userId);
      const totalAvailable = wallet.monthly_balance + wallet.signup_bonus_balance;
      if (totalAvailable < 1) {
        throw {
          status: 402,
          message: "Insufficient credits. You need at least 1 credit to generate.",
        };
      }

      const reservationId = generateId();

      let monthlyDeduction = 0;
      let bonusDeduction = 0;

      if (wallet.monthly_balance >= 1) {
        monthlyDeduction = 1;
      } else {
        monthlyDeduction = 0;
        bonusDeduction = 1;
      }

      database
        .prepare(
          "INSERT INTO ai_generations (id, user_id, request_id, idempotency_key, status, model, prompt_metadata, reserved_credit, monthly_deduction, bonus_deduction, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
        )
        .run(
          reservationId,
          userId,
          idempotencyKey,
          idempotencyKey,
          "pending",
          null,
          null,
          1,
          monthlyDeduction,
          bonusDeduction,
          now
        );

      database
        .prepare(
          "UPDATE credit_wallets SET monthly_balance = monthly_balance - ?, signup_bonus_balance = signup_bonus_balance - ?, updated_at = ? WHERE user_id = ?"
        )
        .run(monthlyDeduction, bonusDeduction, now, userId);

      const ledgerId = generateId();
      database
        .prepare(
          "INSERT INTO credit_ledger (id, user_id, transaction_type, amount, source, reference_id, idempotency_key, description, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
        )
        .run(
          ledgerId,
          userId,
          "reservation",
          -1,
          "ai_generation",
          reservationId,
          idempotencyKey,
          `Reserved 1 credit for AI image generation (monthly: ${monthlyDeduction}, bonus: ${bonusDeduction})`,
          now
        );

      return { reservationId, idempotencyKey, status: "pending", fromCache: false };
    });
  } finally {
  }
}

function consumeReservedCredit(reservationId, status = "succeeded") {
  const database = getDb();
  const now = nowIso();

  try {
    return immediateTransaction(database, () => {
      const gen = database
        .prepare("SELECT * FROM ai_generations WHERE id = ?")
        .get(reservationId);
      if (!gen) {
        throw { status: 404, message: "Generation record not found." };
      }
      if (gen.status !== "pending") {
        throw { status: 409, message: `Generation already ${gen.status}.` };
      }

      database
        .prepare(
          "UPDATE ai_generations SET status = ?, completed_at = ? WHERE id = ?"
        )
        .run(status, now, reservationId);

      const insertLedger = database.prepare(
        "INSERT INTO credit_ledger (id, user_id, transaction_type, amount, source, reference_id, idempotency_key, description, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
      );

      if (gen.monthly_deduction > 0) {
        insertLedger.run(
          crypto.randomUUID(),
          gen.user_id,
          "consumption",
          -gen.monthly_deduction,
          "ai_generation",
          reservationId,
          `consume:${reservationId}:monthly`,
          `Consumed ${gen.monthly_deduction} monthly credit(s)`,
          now
        );
      }

      if (gen.bonus_deduction > 0) {
        insertLedger.run(
          crypto.randomUUID(),
          gen.user_id,
          "consumption",
          -gen.bonus_deduction,
          "ai_generation",
          reservationId,
          `consume:${reservationId}:bonus`,
          `Consumed ${gen.bonus_deduction} signup bonus credit(s)`,
          now
        );
      }

      logCreditConsumed(reservationId, gen.user_id, gen.monthly_deduction, gen.bonus_deduction);

      return {
        reservationId,
        status,
        monthlyDeduction: gen.monthly_deduction,
        bonusDeduction: gen.bonus_deduction,
      };
    });
  } finally {
  }
}

function refundReservedCredit(reservationId, reason = "provider_error") {
  const database = getDb();
  const now = nowIso();

  try {
    return immediateTransaction(database, () => {
      const gen = database
        .prepare("SELECT * FROM ai_generations WHERE id = ?")
        .get(reservationId);
      if (!gen) {
        throw { status: 404, message: "Generation record not found." };
      }
      if (gen.status === "refunded") {
        return {
          reservationId,
          status: "refunded",
          refundedAmount: 0,
          alreadyRefunded: true,
        };
      }
      if (gen.status === "succeeded") {
        throw { status: 409, message: "Cannot refund a successful generation." };
      }

      const monthlyDeduction = gen.monthly_deduction;
      const bonusDeduction = gen.bonus_deduction;

      const refundLedgerId = crypto.randomUUID();
      database
        .prepare(
          "INSERT INTO credit_ledger (id, user_id, transaction_type, amount, source, reference_id, idempotency_key, description, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
        )
        .run(
          refundLedgerId,
          gen.user_id,
          "refund",
          gen.reserved_credit,
          "ai_generation",
          reservationId,
          `refund:${reservationId}`,
          `Refunded ${gen.reserved_credit} credit(s) for failed generation`,
          now
        );

      database
        .prepare(
          "UPDATE credit_wallets SET monthly_balance = monthly_balance + ?, signup_bonus_balance = signup_bonus_balance + ?, updated_at = ? WHERE user_id = ?"
        )
        .run(monthlyDeduction, bonusDeduction, now, gen.user_id);

      database
        .prepare(
          "UPDATE ai_generations SET status = 'refunded', completed_at = ? WHERE id = ?"
        )
        .run(now, reservationId);

      logCreditRefunded(reservationId, gen.user_id, gen.reserved_credit, monthlyDeduction, bonusDeduction, reason);

      return {
        reservationId,
        status: "refunded",
        refundedAmount: gen.reserved_credit,
        monthlyRefunded: monthlyDeduction,
        bonusRefunded: bonusDeduction,
        alreadyRefunded: false,
      };
    });
  } finally {
  }
}

function markProviderCalled(reservationId) {
  const database = getDb();
  const now = nowIso();
  database
    .prepare(
      "UPDATE ai_generations SET provider_called_at = ? WHERE id = ?"
    )
    .run(now, reservationId);
}

function getCreditLedger(userId, { limit = 50, offset = 0 } = {}) {
  const database = getDb();
  const rows = database
    .prepare(
      "SELECT id, transaction_type, amount, source, reference_id, description, created_at FROM credit_ledger WHERE user_id = ? ORDER BY created_at DESC LIMIT ? OFFSET ?"
    )
    .all(userId, limit, offset);
  return rows;
}

function reconcileStaleReservations(maxAgeMs = STALE_RESERVATION_MAX_AGE_MS) {
  const database = getDb();
  const cutoff = new Date(Date.now() - maxAgeMs).toISOString();
  const stale = database
    .prepare(
      "SELECT id FROM ai_generations WHERE status = 'pending' AND created_at < ? AND (provider_called_at IS NULL OR provider_called_at < ?)"
    )
    .all(cutoff, cutoff);

  const reconciled = [];
  for (const row of stale) {
    try {
      refundReservedCredit(row.id);
      reconciled.push(row.id);
    } catch {
    }
  }

  // Also reconcile provider_succeeded_credit_pending that are very old (e.g., > 24h)
  // These are generations where provider succeeded but credit consumption failed
  // They should NOT be refunded - they need manual intervention
  const veryOldCutoff = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const pendingCredit = database
    .prepare(
      "SELECT id FROM ai_generations WHERE status = 'provider_succeeded_credit_pending' AND created_at < ?"
    )
    .all(veryOldCutoff);

  for (const row of pendingCredit) {
    console.warn(
      `[RECONCILIATION] Generation ${row.id} has been in provider_succeeded_credit_pending for >24h. Manual intervention required.`
    );
    // Do NOT auto-refund - these need manual review
  }

  return reconciled;
}

module.exports = {
  getWallet,
  grantSignupBonus,
  grantMonthlyCredits,
  ensureCurrentMonthGranted,
  reserveCredit,
  consumeReservedCredit,
  refundReservedCredit,
  markProviderCalled,
  getCreditLedger,
  reconcileStaleReservations,
  getCurrentMonthKey,
  getNextRefreshDate,
  MONTHLY_CREDITS,
  SIGNUP_BONUS_CREDITS,
  getDb,
  closeDb,
  STALE_RESERVATION_MAX_AGE_MS,
};