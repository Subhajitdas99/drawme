/**
 * Migration v2: Add sessions table and failed_login_attempts table for
 * server-side session revocation and brute-force protection.
 *
 * Safety rules:
 * - No data deletion
 * - Idempotent column/table creation
 * - Preserves all existing user data
 */

const fs = require("fs");
const path = require("path");

const version = 2;
const description = "Add sessions table for revocation and failed_login_attempts for brute-force protection";

function tableExists(db, table) {
  const row = db
    .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?")
    .get(table);
  return !!row;
}

function columnExists(db, table, column) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all();
  return cols.some((c) => c.name === column);
}

function up(db) {
  // 1. Create sessions table for server-side session tracking and revocation
  if (!tableExists(db, "sessions")) {
    db.exec(`
      CREATE TABLE sessions (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        jti TEXT NOT NULL UNIQUE,
        user_agent TEXT,
        ip_hash TEXT,
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        revoked_at TEXT,
        last_used_at TEXT
      )
    `);

    db.exec(`
      CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);
      CREATE INDEX IF NOT EXISTS idx_sessions_jti ON sessions(jti);
      CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions(expires_at);
    `);
  }

  // 2. Create failed_login_attempts table for brute-force protection
  if (!tableExists(db, "failed_login_attempts")) {
    db.exec(`
      CREATE TABLE failed_login_attempts (
        id TEXT PRIMARY KEY,
        email TEXT NOT NULL,
        attempt_count INTEGER NOT NULL DEFAULT 1,
        locked_until TEXT,
        last_attempt_at TEXT NOT NULL,
        created_at TEXT NOT NULL
      )
    `);

    db.exec(`
      CREATE INDEX IF NOT EXISTS idx_failed_login_email ON failed_login_attempts(email);
      CREATE INDEX IF NOT EXISTS idx_failed_login_locked_until ON failed_login_attempts(locked_until);
    `);
  }

  // 3. Add last_login_ip_hash to users table for session correlation (optional, idempotent)
  if (!columnExists(db, "users", "last_login_ip_hash")) {
    db.exec("ALTER TABLE users ADD COLUMN last_login_ip_hash TEXT");
  }
}

function down(db) {
  // Revert: drop new tables, remove column from users
  db.exec("DROP TABLE IF EXISTS sessions");
  db.exec("DROP TABLE IF EXISTS failed_login_attempts");

  // SQLite doesn't support DROP COLUMN easily, so we leave the column
  // (data-preserving, no harm in keeping it)
}

module.exports = { version, description, up, down };