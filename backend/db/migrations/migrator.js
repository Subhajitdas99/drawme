const fs = require("fs");
const path = require("path");

const MIGRATIONS_DIR = __dirname;

/**
 * Get the list of migration files sorted by filename.
 * Migration files must be named: <version>_<name>.js
 * Each exports: { version, description, up(db), down(db) }
 */
function listMigrations() {
  if (!fs.existsSync(MIGRATIONS_DIR)) {
    return [];
  }
  return fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith(".js"))
    .sort()
    .map((f) => {
      const mod = require(path.join(MIGRATIONS_DIR, f));
      return { file: f, ...mod };
    });
}

/**
 * Ensure the schema_version table exists.
 */
function ensureSchemaVersionTable(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_version (
      version INTEGER PRIMARY KEY,
      description TEXT NOT NULL,
      applied_at TEXT NOT NULL
    )
  `);
}

/**
 * Get the currently applied migration version.
 * Returns 0 if no migrations have been applied.
 */
function getCurrentVersion(db) {
  const row = db
    .prepare("SELECT MAX(version) AS v FROM schema_version")
    .get();
  return row.v || 0;
}

/**
 * Check if a migration version has already been applied.
 */
function isApplied(db, version) {
  const row = db
    .prepare("SELECT 1 FROM schema_version WHERE version = ?")
    .get(version);
  return !!row;
}

/**
 * Record a migration as applied.
 */
function recordMigration(db, version, description) {
  const now = new Date().toISOString();
  db.prepare(
    "INSERT INTO schema_version (version, description, applied_at) VALUES (?, ?, ?)"
  ).run(version, description, now);
}

/**
 * Create a backup of the database file before migration.
 * Checkpoints the WAL then copies the .db, -wal, and -shm files.
 * Returns the backup file path.
 */
function backupDatabase(db, dbPath) {
  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
  const backupPath = `${dbPath}.backup-${timestamp}`;

  // Checkpoint the WAL to ensure all data is in the main database file
  try {
    db.pragma("wal_checkpoint(TRUNCATE)");
  } catch {
    // Ignore checkpoint errors; proceed with file copy anyway
  }

  // Copy the main database file
  fs.copyFileSync(dbPath, backupPath);

  // Also copy WAL and SHM files if they exist
  for (const suffix of ["-wal", "-shm"]) {
    const src = `${dbPath}${suffix}`;
    if (fs.existsSync(src)) {
      fs.copyFileSync(src, `${backupPath}${suffix}`);
    }
  }

  return backupPath;
}

/**
 * Run pending migrations against the database.
 * Returns { migrations: [...], backup: <path|null>, skipped: [...] }.
 * Throws if a migration fails or if duplicate idempotency keys block a unique constraint.
 */
function runMigrations(db, dbPath, { forceBackup = false } = {}) {
  ensureSchemaVersionTable(db);
  const currentVersion = getCurrentVersion(db);
  const migrations = listMigrations();

  const pending = migrations.filter((m) => m.version > currentVersion && !isApplied(db, m.version));
  const applied = [];

  let backupPath = null;

  // Backup before any migration if the database file exists and is not :memory:
  const isExistingFile = dbPath !== ":memory:" && fs.existsSync(dbPath);
  if (pending.length > 0 && isExistingFile) {
    backupPath = backupDatabase(db, dbPath);
  } else if (pending.length > 0 && forceBackup) {
    backupPath = backupDatabase(db, dbPath);
  }

  for (const migration of pending) {
    // Begin a transaction for the migration
    db.exec("BEGIN IMMEDIATE");
    try {
      migration.up(db);
      recordMigration(db, migration.version, migration.description);
      db.exec("COMMIT");
      applied.push(migration);
    } catch (err) {
      try {
        db.exec("ROLLBACK");
      } catch {
        // Ignore rollback errors
      }
      throw new Error(
        `Migration v${migration.version} (${migration.description}) failed: ${err.message}`
      );
    }
  }

  return { migrations: applied, backup: backupPath, skipped: migrations.filter((m) => m.version <= currentVersion) };
}

module.exports = {
  listMigrations,
  ensureSchemaVersionTable,
  getCurrentVersion,
  isApplied,
  recordMigration,
  backupDatabase,
  runMigrations,
};