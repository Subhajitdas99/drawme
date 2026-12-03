// Database Migration Tests
// Tests schema_version tracking, migration v1, backup, duplicate detection, idempotency

process.env.DATABASE_PATH = ":memory:";
process.env.JWT_SECRET = "test-secret-key-that-is-at-least-32-chars-long";

const fs = require("fs");
const path = require("path");
const os = require("os");
const Database = require("better-sqlite3");
const { initDb, closeDb } = require("../db/init");
const {
  runMigrations,
  getCurrentVersion,
  backupDatabase,
} = require("../db/migrations/migrator");

const OLD_SCHEMA_SQL = `
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  last_login_at TEXT
);

CREATE TABLE IF NOT EXISTS credit_wallets (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  signup_bonus_balance INTEGER NOT NULL DEFAULT 0,
  monthly_balance INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS credit_ledger (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  transaction_type TEXT NOT NULL,
  amount INTEGER NOT NULL,
  source TEXT NOT NULL,
  reference_id TEXT,
  idempotency_key TEXT UNIQUE,
  description TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ai_generations (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  request_id TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  model TEXT,
  prompt_metadata TEXT,
  reserved_credit INTEGER NOT NULL DEFAULT 0,
  provider_error_code TEXT,
  created_at TEXT NOT NULL,
  completed_at TEXT
);

CREATE TABLE IF NOT EXISTS monthly_grants (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  month_key TEXT NOT NULL,
  granted_at TEXT NOT NULL,
  PRIMARY KEY (user_id, month_key)
);
`;

function createOldSchemaDb(dbPath) {
  const db = new Database(dbPath);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  db.exec(OLD_SCHEMA_SQL);
  const now = new Date().toISOString();
  db.prepare(
    "INSERT INTO users (id, email, password_hash, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)"
  ).run("user-1", "old@test.com", "hash", "active", now, now);
  db.prepare(
    "INSERT INTO credit_wallets (user_id, signup_bonus_balance, monthly_balance, updated_at) VALUES (?, ?, ?, ?)"
  ).run("user-1", 3, 3, now);
  db.prepare(
    "INSERT INTO ai_generations (id, user_id, request_id, idempotency_key, status, reserved_credit, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)"
  ).run("gen-1", "user-1", "req-1", "key-1", "pending", 1, now);
  db.close();
}

function createOldSchemaDbWithDuplicates(dbPath) {
  const db = new Database(dbPath);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  db.exec(OLD_SCHEMA_SQL);
  const now = new Date().toISOString();
  db.prepare(
    "INSERT INTO users (id, email, password_hash, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)"
  ).run("user-1", "dup@test.com", "hash", "active", now, now);
  db.prepare(
    "INSERT INTO credit_wallets (user_id, signup_bonus_balance, monthly_balance, updated_at) VALUES (?, ?, ?, ?)"
  ).run("user-1", 3, 3, now);
  db.prepare(
    "INSERT INTO ai_generations (id, user_id, request_id, idempotency_key, status, reserved_credit, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)"
  ).run("gen-1", "user-1", "req-1", "dup-key", "pending", 1, now);
  db.prepare(
    "INSERT INTO ai_generations (id, user_id, request_id, idempotency_key, status, reserved_credit, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)"
  ).run("gen-2", "user-1", "req-2", "dup-key", "pending", 1, now);
  db.close();
}

function columnExists(db, table, column) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all();
  return cols.some((c) => c.name === column);
}

function getUniqueConstraints(db, table) {
  const row = db
    .prepare("SELECT sql FROM sqlite_master WHERE name = ? AND type = 'table'")
    .get(table);
  return row ? row.sql : null;
}

function cleanupDbFiles(dbPath) {
  try {
    if (fs.existsSync(dbPath)) fs.unlinkSync(dbPath);
  } catch {}
  try {
    const dir = path.dirname(dbPath);
    const base = path.basename(dbPath);
    const files = fs.readdirSync(dir).filter(
      (f) => f.startsWith(base) && f.includes("backup")
    );
    for (const f of files) {
      fs.unlinkSync(path.join(dir, f));
    }
  } catch {}
}

function reinitWithPath(dbPath) {
  process.env.DATABASE_PATH = dbPath;
  closeDb();
  delete require.cache[require.resolve("../db/init")];
  const { initDb: freshInitDb } = require("../db/init");
  return freshInitDb();
}

function resetToMemory() {
  process.env.DATABASE_PATH = ":memory:";
  closeDb();
  delete require.cache[require.resolve("../db/init")];
  require("../db/init");
}

describe("Database Migration System", () => {
  afterEach(() => {
    resetToMemory();
  });

  describe("Fresh database", () => {
    test("applies migration v1 automatically and tracks schema_version", () => {
      const dbPath = path.join(os.tmpdir(), `drawme-migration-fresh-${Date.now()}.db`);
      try {
        const db = reinitWithPath(dbPath);

        // Migration v1 should be applied
        const version = getCurrentVersion(db);
        expect(version).toBeGreaterThanOrEqual(1);

        // Check new columns exist
        expect(columnExists(db, "ai_generations", "monthly_deduction")).toBe(true);
        expect(columnExists(db, "ai_generations", "bonus_deduction")).toBe(true);
        expect(columnExists(db, "ai_generations", "provider_called_at")).toBe(true);

        // Check UNIQUE constraint on idempotency_key
        const sql = getUniqueConstraints(db, "ai_generations");
        expect(sql).toContain("UNIQUE");

        // schema_version table should exist
        expect(columnExists(db, "schema_version", "version")).toBe(true);
        expect(columnExists(db, "schema_version", "description")).toBe(true);
        expect(columnExists(db, "schema_version", "applied_at")).toBe(true);

        db.close();
        cleanupDbFiles(dbPath);
      } finally {
        resetToMemory();
      }
    });
  });

  describe("Previous schema database (migration path)", () => {
    test("migrates old schema to new schema with safe defaults", () => {
      const dbPath = path.join(os.tmpdir(), `drawme-migration-old-${Date.now()}.db`);
      try {
        createOldSchemaDb(dbPath);

        const db = reinitWithPath(dbPath);

        // Version should be 3 (v1 + v2 + v3)
        const version = getCurrentVersion(db);
        expect(version).toBe(3);

        // New columns should exist
        expect(columnExists(db, "ai_generations", "monthly_deduction")).toBe(true);
        expect(columnExists(db, "ai_generations", "bonus_deduction")).toBe(true);
        expect(columnExists(db, "ai_generations", "provider_called_at")).toBe(true);

        // Existing records should have safe defaults
        const gen = db.prepare("SELECT * FROM ai_generations WHERE id = 'gen-1'").get();
        expect(gen.monthly_deduction).toBe(0);
        expect(gen.bonus_deduction).toBe(0);
        expect(gen.provider_called_at).toBeNull();

        // UNIQUE constraint should be applied
        const sql = getUniqueConstraints(db, "ai_generations");
        expect(sql).toContain("UNIQUE");

        // Existing data should be preserved
        const user = db.prepare("SELECT * FROM users WHERE id = 'user-1'").get();
        expect(user.email).toBe("old@test.com");
        const wallet = db.prepare("SELECT * FROM credit_wallets WHERE user_id = 'user-1'").get();
        expect(wallet.signup_bonus_balance).toBe(3);
        expect(wallet.monthly_balance).toBe(3);
        const genCount = db.prepare("SELECT COUNT(*) AS c FROM ai_generations").get().c;
        expect(genCount).toBe(1);

        db.close();
        cleanupDbFiles(dbPath);
      } finally {
        resetToMemory();
      }
    });

    test("creates a backup file before migration", () => {
      const dbPath = path.join(os.tmpdir(), `drawme-migration-backup-${Date.now()}.db`);
      try {
        createOldSchemaDb(dbPath);

        const dir = path.dirname(dbPath);
        const base = path.basename(dbPath);
        const beforeBackups = fs
          .readdirSync(dir)
          .filter((f) => f.startsWith(base) && f.includes("backup"));

        const db = reinitWithPath(dbPath);

        // A backup file should have been created
        const afterBackups = fs
          .readdirSync(dir)
          .filter((f) => f.startsWith(base) && f.includes("backup"));
        expect(afterBackups.length).toBeGreaterThan(beforeBackups.length);

        // Verify backup is a valid SQLite database
        const backupFile = fs
          .readdirSync(dir)
          .find((f) => f.startsWith(base) && f.includes("backup"));
        const backupPath = path.join(dir, backupFile);
        const backupDb = new Database(backupPath);
        const backupUserCount = backupDb
          .prepare("SELECT COUNT(*) AS c FROM users")
          .get().c;
        expect(backupUserCount).toBe(1);
        backupDb.close();

        db.close();
        cleanupDbFiles(dbPath);
        // Also clean up the backup file
        try { fs.unlinkSync(backupPath); } catch {}
      } finally {
        resetToMemory();
      }
    });
  });

  describe("Already migrated database (idempotency)", () => {
    test("skips migration if already applied", () => {
      const dbPath = path.join(os.tmpdir(), `drawme-migration-idem-${Date.now()}.db`);
      try {
        // First, create and migrate
        createOldSchemaDb(dbPath);

        let db = reinitWithPath(dbPath);
        expect(getCurrentVersion(db)).toBe(3);
        db.close();

        // Re-init - should skip migration (already at v3)
        db = reinitWithPath(dbPath);
        expect(getCurrentVersion(db)).toBe(3);

        // New columns still exist
        expect(columnExists(db, "ai_generations", "monthly_deduction")).toBe(true);

        // Data still intact
        const user = db.prepare("SELECT * FROM users WHERE id = 'user-1'").get();
        expect(user.email).toBe("old@test.com");

        db.close();
        cleanupDbFiles(dbPath);
      } finally {
        resetToMemory();
      }
    });
  });

  describe("Duplicate idempotency keys (migration blocking)", () => {
    test("stops migration and reports duplicates instead of deleting records", () => {
      const dbPath = path.join(os.tmpdir(), `drawme-migration-dup-${Date.now()}.db`);
      try {
        createOldSchemaDbWithDuplicates(dbPath);

        expect(() => {
          reinitWithPath(dbPath);
        }).toThrow(/duplicate keys found/);

        // Verify records still exist (not deleted)
        const db = new Database(dbPath);
        const genCount = db.prepare("SELECT COUNT(*) AS c FROM ai_generations").get().c;
        expect(genCount).toBe(2); // Both records still there

        // Version should NOT be 1 (migration failed)
        const version = getCurrentVersion(db);
        expect(version).toBe(0);

        // UNIQUE constraint should NOT be applied
        const sql = getUniqueConstraints(db, "ai_generations");
        expect(sql).not.toContain("UNIQUE");

        db.close();
        cleanupDbFiles(dbPath);
      } finally {
        resetToMemory();
      }
    });
  });

  describe("Backup utility", () => {
    test("creates a consistent backup of an existing database", () => {
      const dbPath = path.join(os.tmpdir(), `drawme-migration-backuputil-${Date.now()}.db`);
      try {
        createOldSchemaDb(dbPath);

        const db = new Database(dbPath);
        const backupPath = backupDatabase(db, dbPath);

        expect(fs.existsSync(backupPath)).toBe(true);

        // Verify backup contains same data
        const backupDb = new Database(backupPath);
        const count = backupDb
          .prepare("SELECT COUNT(*) AS c FROM ai_generations")
          .get().c;
        expect(count).toBe(1);
        backupDb.close();

        db.close();
        fs.unlinkSync(dbPath);
        fs.unlinkSync(backupPath);
      } finally {
        resetToMemory();
      }
    });
  });
});
