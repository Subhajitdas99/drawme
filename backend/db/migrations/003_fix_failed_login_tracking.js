/**
 * Migration v3: Redesign failed_login_attempts for IP-based tracking and progressive cooldown
 *
 * Threat model:
 * - Attacker knows victim's email and wants to deny service (account lockout DoS)
 * - Attacker may use single IP or distributed IPs
 * - Legitimate user must be able to login from their own IP even if attacker targets their account
 *
 * Design:
 * - Track failed attempts per (email, ip_hash) pair
 * - Account-level risk score aggregates across IPs for distributed attack detection
 * - Progressive cooldown: 5 failures = 15min, 10 = 1hr, 20 = 24hr (per IP)
 * - Global account lockout only at high risk threshold (e.g., 50 failures across 5+ IPs)
 * - Successful login clears only that IP's counter
 * - Expired entries auto-cleaned
 *
 * Safety:
 * - No data deletion of existing users/passwords/wallets
 * - Additive schema changes
 * - Backward compatible: old table renamed, new table created
 */

const fs = require("fs");
const path = require("path");

const version = 3;
const description = "Redesign failed_login_attempts for IP-based tracking and progressive cooldown";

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
  // 1. Rename old table for backup (preserves data for rollback)
  if (tableExists(db, "failed_login_attempts") && !tableExists(db, "failed_login_attempts_v2_backup")) {
    db.exec("ALTER TABLE failed_login_attempts RENAME TO failed_login_attempts_v2_backup");
  }

  // 2. Create new failed_login_attempts table with IP-based tracking
  if (!tableExists(db, "failed_login_attempts")) {
    db.exec(`
      CREATE TABLE failed_login_attempts (
        id TEXT PRIMARY KEY,
        email TEXT NOT NULL,
        ip_hash TEXT NOT NULL,
        attempt_count INTEGER NOT NULL DEFAULT 1,
        locked_until TEXT,
        last_attempt_at TEXT NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE(email, ip_hash)
      )
    `);

    db.exec(`
      CREATE INDEX IF NOT EXISTS idx_failed_login_email ON failed_login_attempts(email);
      CREATE INDEX IF NOT EXISTS idx_failed_login_ip_hash ON failed_login_attempts(ip_hash);
      CREATE INDEX IF NOT EXISTS idx_failed_login_locked_until ON failed_login_attempts(locked_until);
      CREATE INDEX IF NOT EXISTS idx_failed_login_email_ip ON failed_login_attempts(email, ip_hash);
    `);
  }

  // 3. Create account_risk table for distributed attack detection
  if (!tableExists(db, "account_risk")) {
    db.exec(`
      CREATE TABLE account_risk (
        id TEXT PRIMARY KEY,
        email TEXT NOT NULL UNIQUE,
        total_failures INTEGER NOT NULL DEFAULT 0,
        distinct_ips INTEGER NOT NULL DEFAULT 0,
        risk_score INTEGER NOT NULL DEFAULT 0,
        global_locked_until TEXT,
        last_updated_at TEXT NOT NULL,
        created_at TEXT NOT NULL
      )
    `);

    db.exec(`
      CREATE INDEX IF NOT EXISTS idx_account_risk_email ON account_risk(email);
      CREATE INDEX IF NOT EXISTS idx_account_risk_locked_until ON account_risk(global_locked_until);
    `);
  }
}

function down(db) {
  // Restore old table
  db.exec("DROP TABLE IF EXISTS failed_login_attempts");
  db.exec("DROP TABLE IF EXISTS account_risk");
  if (tableExists(db, "failed_login_attempts_v2_backup")) {
    db.exec("ALTER TABLE failed_login_attempts_v2_backup RENAME TO failed_login_attempts");
  }
}

module.exports = { version, description, up, down };