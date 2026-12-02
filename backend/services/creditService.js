const crypto = require("crypto");
const { initDb } = require("../db/init");

const MONTHLY_CREDITS = 3;
const SIGNUP_BONUS_CREDITS = 3;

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

/**
 * Get the current calendar month key (YYYY-MM) in Asia/Kolkata timezone.
 */
function getCurrentMonthKey() {
  const now = new Date();
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
  }).format(now);
}

/**
 * Get the next monthly refresh date (first day of next month in Asia/Kolkata).
 */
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
  return new Date(Date.UTC(nextYear, nextMonth - 1, 1, 18, 30, 0, 0)).toISOString(); // 00:00 IST = 18:30 UTC previous day
}

/**
 * Ensure the user's wallet row exists.
 */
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
 * Grant signup bonus credits (3) idempotently.
 * Returns the number of credits actually granted.
 */
function grantSignupBonus(userId, database = null) {
  const ownDb = !database;
  const db = database || getDb();
  const now = nowIso();

  try {
    ensureWallet(userId, db);

    const existing = db
      .prepare(
        "SELECT id FROM credit_ledger WHERE user_id = ? AND transaction_type = 'signup_bonus'"
      )
      .get(userId);

    if (existing) {
      return 0; // Already granted
    }

    const id = generateId();
    const idempotencyKey = `signup_bonus:${userId}`;

    const insertLedger = db.prepare(
      "INSERT INTO credit_ledger (id, user_id, transaction_type, amount, source, reference_id, idempotency_key, description, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
    );
    insertLedger.run(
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

    db.prepare(
      "UPDATE credit_wallets SET signup_bonus_balance = signup_bonus_balance + ?, updated_at = ? WHERE user_id = ?"
    ).run(SIGNUP_BONUS_CREDITS, now, userId);

    return SIGNUP_BONUS_CREDITS;
  } finally {
    if (ownDb && db) {
      // Don't close shared db
    }
  }
}

/**
 * Grant monthly credits (3) idempotently for the given month key.
 * Returns the number of credits actually granted.
 */
function grantMonthlyCredits(userId, monthKey, database = null) {
  const ownDb = !database;
  const db = database || getDb();
  const now = nowIso();

  try {
    ensureWallet(userId, db);

    const existing = db
      .prepare(
        "SELECT user_id FROM monthly_grants WHERE user_id = ? AND month_key = ?"
      )
      .get(userId, monthKey);

    if (existing) {
      return 0; // Already granted for this month
    }

    const id = generateId();
    const idempotencyKey = `monthly_grant:${userId}:${monthKey}`;

    const insertLedger = db.prepare(
      "INSERT INTO credit_ledger (id, user_id, transaction_type, amount, source, reference_id, idempotency_key, description, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
    );
    insertLedger.run(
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

    db.prepare(
      "INSERT INTO monthly_grants (user_id, month_key, granted_at) VALUES (?, ?, ?)"
    ).run(userId, monthKey, now);

    db.prepare(
      "UPDATE credit_wallets SET monthly_balance = monthly_balance + ?, updated_at = ? WHERE user_id = ?"
    ).run(MONTHLY_CREDITS, now, userId);

    return MONTHLY_CREDITS;
  } finally {
    if (ownDb && db) {
      // Don't close shared db
    }
  }
}

/**
 * Ensure the current month's allowance is granted before returning wallet.
 */
function ensureCurrentMonthGranted(userId, database = null) {
  const ownDb = !database;
  const db = database || getDb();
  const monthKey = getCurrentMonthKey();

  try {
    grantMonthlyCredits(userId, monthKey, db);
    return monthKey;
  } finally {
    if (ownDb && db) {
      // Don't close shared db
    }
  }
}

/**
 * Get the user's wallet with current month grant ensured.
 */
function getWallet(userId) {
  const db = getDb();
  ensureWallet(userId, db);
  ensureCurrentMonthGranted(userId, db);

  const wallet = db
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

/**
 * Reserve exactly 1 credit atomically.
 * Returns { reservationId, idempotencyKey } or throws if insufficient credits.
 */
function reserveCredit(userId, idempotencyKey) {
  const db = getDb();
  const now = nowIso();

  // Ensure wallet and current month grant exist
  ensureWallet(userId, db);
  ensureCurrentMonthGranted(userId, db);

  // Check idempotency - if this key already has a reservation, return existing
  const existing = db
    .prepare(
      "SELECT id, status FROM ai_generations WHERE idempotency_key = ? AND user_id = ?"
    )
    .get(idempotencyKey, userId);

  if (existing) {
    // Return existing reservation regardless of status so the route handler
    // can return the cached result (idempotency).
    return { reservationId: existing.id, idempotencyKey, status: existing.status };
  }

  // Check available balance
  const wallet = db.prepare("SELECT * FROM credit_wallets WHERE user_id = ?").get(userId);
  const totalAvailable = wallet.monthly_balance + wallet.signup_bonus_balance;
  if (totalAvailable < 1) {
    throw { status: 402, message: "Insufficient credits. You need at least 1 credit to generate." };
  }

  const reservationId = generateId();

  const insertGeneration = db.prepare(
    "INSERT INTO ai_generations (id, user_id, request_id, idempotency_key, status, model, prompt_metadata, reserved_credit, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
  );
  insertGeneration.run(
    reservationId,
    userId,
    idempotencyKey, // use idempotency key as request_id too
    idempotencyKey,
    "pending",
    null,
    null,
    1,
    now
  );

  const insertLedger = db.prepare(
    "INSERT INTO credit_ledger (id, user_id, transaction_type, amount, source, reference_id, idempotency_key, description, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
  );
  const ledgerId = generateId();
  insertLedger.run(
    ledgerId,
    userId,
    "reservation",
    -1,
    "ai_generation",
    reservationId,
    idempotencyKey,
    "Reserved 1 credit for AI image generation",
    now
  );

  return { reservationId, idempotencyKey, status: "pending" };
}

/**
 * Consume a reserved credit (mark generation as succeeded).
 */
function consumeReservedCredit(reservationId, status = "succeeded") {
  const db = getDb();
  const now = nowIso();

  const gen = db
    .prepare("SELECT * FROM ai_generations WHERE id = ?")
    .get(reservationId);
  if (!gen) {
    throw { status: 404, message: "Generation record not found." };
  }
  if (gen.status !== "pending") {
    throw { status: 409, message: `Generation already ${gen.status}.` };
  }

  const wallet = db.prepare("SELECT * FROM credit_wallets WHERE user_id = ?").get(gen.user_id);
  if (!wallet) {
    throw { status: 404, message: "Wallet not found." };
  }

  // Spend monthly first, then signup bonus
  let remainingToDeduct = 1;
  let monthlyDeduction = 0;
  let bonusDeduction = 0;

  if (wallet.monthly_balance >= remainingToDeduct) {
    monthlyDeduction = remainingToDeduct;
    remainingToDeduct = 0;
  } else {
    monthlyDeduction = wallet.monthly_balance;
    remainingToDeduct -= wallet.monthly_balance;
    bonusDeduction = remainingToDeduct;
  }

  const updateWallet = db.prepare(
    "UPDATE credit_wallets SET monthly_balance = monthly_balance - ?, signup_bonus_balance = signup_bonus_balance - ?, updated_at = ? WHERE user_id = ?"
  );
  updateWallet.run(monthlyDeduction, bonusDeduction, now, gen.user_id);

  const insertLedger = db.prepare(
    "INSERT INTO credit_ledger (id, user_id, transaction_type, amount, source, reference_id, idempotency_key, description, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
  );

  if (monthlyDeduction > 0) {
    insertLedger.run(
      crypto.randomUUID(),
      gen.user_id,
      "consumption",
      -monthlyDeduction,
      "ai_generation",
      reservationId,
      `consume:${reservationId}:monthly`,
      `Consumed ${monthlyDeduction} monthly credit(s)`,
      now
    );
  }

  if (bonusDeduction > 0) {
    insertLedger.run(
      crypto.randomUUID(),
      gen.user_id,
      "consumption",
      -bonusDeduction,
      "ai_generation",
      reservationId,
      `consume:${reservationId}:bonus`,
      `Consumed ${bonusDeduction} signup bonus credit(s)`,
      now
    );
  }

  db.prepare(
    "UPDATE ai_generations SET status = ?, completed_at = ? WHERE id = ?"
  ).run(status, now, reservationId);

  return { reservationId, status, monthlyDeduction, bonusDeduction };
}

/**
 * Refund a reserved credit (mark generation as failed/refunded).
 */
function refundReservedCredit(reservationId) {
  const db = getDb();
  const now = nowIso();

  const gen = db
    .prepare("SELECT * FROM ai_generations WHERE id = ?")
    .get(reservationId);
  if (!gen) {
    throw { status: 404, message: "Generation record not found." };
  }
  if (gen.status === "refunded") {
    throw { status: 409, message: "Credit already refunded." };
  }
  if (gen.status === "succeeded") {
    throw { status: 409, message: "Cannot refund a successful generation." };
  }

  const insertLedger = db.prepare(
    "INSERT INTO credit_ledger (id, user_id, transaction_type, amount, source, reference_id, idempotency_key, description, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
  );
  const refundLedgerId = crypto.randomUUID();
  insertLedger.run(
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

  db.prepare(
    "UPDATE credit_wallets SET monthly_balance = monthly_balance + ?, updated_at = ? WHERE user_id = ?"
  ).run(gen.reserved_credit, now, gen.user_id);

  db.prepare(
    "UPDATE ai_generations SET status = 'refunded', completed_at = ? WHERE id = ?"
  ).run(now, reservationId);

  return { reservationId, status: "refunded", refundedAmount: gen.reserved_credit };
}

/**
 * Get the credit ledger for a user (paginated).
 */
function getCreditLedger(userId, { limit = 50, offset = 0 } = {}) {
  const db = getDb();
  const rows = db
    .prepare(
      "SELECT id, transaction_type, amount, source, reference_id, description, created_at FROM credit_ledger WHERE user_id = ? ORDER BY created_at DESC LIMIT ? OFFSET ?"
    )
    .all(userId, limit, offset);
  return rows;
}

/**
 * Reconcile stale pending reservations (older than timeout).
 * This should be called on startup and periodically.
 * Returns list of reconciled reservation IDs.
 */
function reconcileStaleReservations(maxAgeMs = 10 * 60 * 1000) {
  const db = getDb();
  const cutoff = new Date(Date.now() - maxAgeMs).toISOString();
  const stale = db
    .prepare(
      "SELECT id FROM ai_generations WHERE status = 'pending' AND created_at < ?"
    )
    .all(cutoff);

  const reconciled = [];
  for (const row of stale) {
    try {
      refundReservedCredit(row.id);
      reconciled.push(row.id);
    } catch {
      // Skip if already resolved
    }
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
  getCreditLedger,
  reconcileStaleReservations,
  getCurrentMonthKey,
  getNextRefreshDate,
  MONTHLY_CREDITS,
  SIGNUP_BONUS_CREDITS,
  getDb,
};
