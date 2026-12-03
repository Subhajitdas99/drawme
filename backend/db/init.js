const fs = require("fs");
const path = require("path");
const Database = require("better-sqlite3");
const { runMigrations } = require("./migrations/migrator");

const DB_PATH = process.env.DATABASE_PATH || path.join(__dirname, "drawme.db");
const SCHEMA_PATH = path.join(__dirname, "schema.sql");

let dbInstance = null;

function initDb() {
  if (!dbInstance) {
    const db = new Database(DB_PATH);
    db.pragma("journal_mode = WAL");
    db.pragma("foreign_keys = ON");

    // Apply base schema (idempotent via CREATE TABLE IF NOT EXISTS)
    const schemaSql = fs.readFileSync(SCHEMA_PATH, "utf8");
    db.exec(schemaSql);

    // Run pending migrations against existing databases
    const isExistingFile = DB_PATH !== ":memory:" && fs.existsSync(DB_PATH);
    const migrationResult = runMigrations(db, DB_PATH, { forceBackup: false });

    if (migrationResult.backup) {
      // eslint-disable-next-line no-console
      console.log(
        `[db] Pre-migration backup created: ${migrationResult.backup}`
      );
    }

    if (migrationResult.migrations.length > 0) {
      // eslint-disable-next-line no-console
      console.log(
        `[db] Applied ${migrationResult.migrations.length} migration(s): ` +
          migrationResult.migrations.map((m) => `v${m.version}`).join(", ")
      );
    }

    dbInstance = db;
  }
  return dbInstance;
}

function closeDb() {
  if (dbInstance) {
    dbInstance.close();
    dbInstance = null;
  }
}

module.exports = { initDb, DB_PATH, closeDb };