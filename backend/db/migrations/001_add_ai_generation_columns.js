/**
 * Migration v1: Add monthly_deduction, bonus_deduction, provider_called_at
 * columns to ai_generations and enforce UNIQUE constraint on idempotency_key.
 *
 * Safety rules:
 * - Existing records get safe default values (0 for deductions, NULL for provider_called_at).
 * - Duplicate idempotency_keys are checked BEFORE applying the UNIQUE constraint.
 * - If duplicates exist, the migration throws and stops. Records are NOT deleted.
 * - Transaction management is handled by the migrator (BEGIN IMMEDIATE/COMMIT/ROLLBACK).
 *   This migration must NOT issue its own BEGIN/COMMIT.
 */

const fs = require("fs");
const path = require("path");

const version = 1;
const description = "Add monthly_deduction, bonus_deduction, provider_called_at to ai_generations and UNIQUE idempotency_key";

function columnExists(db, table, column) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all();
  return cols.some((c) => c.name === column);
}

function findDuplicateIdempotencyKeys(db) {
  const rows = db
    .prepare(
      "SELECT idempotency_key, COUNT(*) AS cnt FROM ai_generations GROUP BY idempotency_key HAVING cnt > 1"
    )
    .all();
  return rows;
}

function up(db) {
  // 1. Add new columns if they don't already exist (idempotent)
  if (!columnExists(db, "ai_generations", "monthly_deduction")) {
    db.exec(
      "ALTER TABLE ai_generations ADD COLUMN monthly_deduction INTEGER NOT NULL DEFAULT 0"
    );
  }

  if (!columnExists(db, "ai_generations", "bonus_deduction")) {
    db.exec(
      "ALTER TABLE ai_generations ADD COLUMN bonus_deduction INTEGER NOT NULL DEFAULT 0"
    );
  }

  if (!columnExists(db, "ai_generations", "provider_called_at")) {
    db.exec(
      "ALTER TABLE ai_generations ADD COLUMN provider_called_at TEXT"
    );
  }

  // 2. Check for duplicate idempotency_key values before applying UNIQUE constraint
  const duplicates = findDuplicateIdempotencyKeys(db);
  if (duplicates.length > 0) {
    const details = duplicates
      .map((d) => `  - idempotency_key="${d.idempotency_key}" appears ${d.cnt} times`)
      .join("\n");
    throw new Error(
      `Cannot apply UNIQUE constraint on ai_generations.idempotency_key: duplicate keys found.\n${details}\n\nResolve duplicates manually before re-running migration.`
    );
  }

  // 3. Recreate ai_generations table with UNIQUE constraint on idempotency_key
  // SQLite does not support ALTER TABLE ADD CONSTRAINT UNIQUE.
  db.exec(`
    CREATE TABLE ai_generations_new (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      request_id TEXT NOT NULL,
      idempotency_key TEXT NOT NULL UNIQUE,
      status TEXT NOT NULL DEFAULT 'pending',
      model TEXT,
      prompt_metadata TEXT,
      reserved_credit INTEGER NOT NULL DEFAULT 0,
      monthly_deduction INTEGER NOT NULL DEFAULT 0,
      bonus_deduction INTEGER NOT NULL DEFAULT 0,
      provider_error_code TEXT,
      provider_called_at TEXT,
      created_at TEXT NOT NULL,
      completed_at TEXT
    )
  `);

  db.exec(`
    INSERT INTO ai_generations_new
    SELECT id, user_id, request_id, idempotency_key, status, model, prompt_metadata,
           reserved_credit, monthly_deduction, bonus_deduction, provider_error_code,
           provider_called_at, created_at, completed_at
    FROM ai_generations
  `);

  db.exec("DROP TABLE ai_generations");
  db.exec("ALTER TABLE ai_generations_new RENAME TO ai_generations");

  // Recreate indexes
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_ai_generations_user_id ON ai_generations(user_id);
    CREATE INDEX IF NOT EXISTS idx_ai_generations_created_at ON ai_generations(created_at);
    CREATE INDEX IF NOT EXISTS idx_ai_generations_status ON ai_generations(status);
  `);
}

function down(db) {
  // Revert: remove UNIQUE constraint by recreating table without it
  // Columns remain (data-preserving), but UNIQUE constraint is dropped
  db.exec(`
    CREATE TABLE ai_generations_new (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      request_id TEXT NOT NULL,
      idempotency_key TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      model TEXT,
      prompt_metadata TEXT,
      reserved_credit INTEGER NOT NULL DEFAULT 0,
      monthly_deduction INTEGER NOT NULL DEFAULT 0,
      bonus_deduction INTEGER NOT NULL DEFAULT 0,
      provider_error_code TEXT,
      provider_called_at TEXT,
      created_at TEXT NOT NULL,
      completed_at TEXT
    )
  `);

  db.exec(`
    INSERT INTO ai_generations_new
    SELECT id, user_id, request_id, idempotency_key, status, model, prompt_metadata,
           reserved_credit, monthly_deduction, bonus_deduction, provider_error_code,
           provider_called_at, created_at, completed_at
    FROM ai_generations
  `);

  db.exec("DROP TABLE ai_generations");
  db.exec("ALTER TABLE ai_generations_new RENAME TO ai_generations");

  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_ai_generations_user_id ON ai_generations(user_id);
    CREATE INDEX IF NOT EXISTS idx_ai_generations_created_at ON ai_generations(created_at);
    CREATE INDEX IF NOT EXISTS idx_ai_generations_status ON ai_generations(status);
  `);
}

module.exports = { version, description, up, down };