const fs = require("fs");
const path = require("path");
const Database = require("better-sqlite3");

const DB_PATH = process.env.DATABASE_PATH || path.join(__dirname, "drawme.db");
const SCHEMA_PATH = path.join(__dirname, "schema.sql");

let dbInstance = null;

function initDb() {
  if (!dbInstance) {
    const db = new Database(DB_PATH);
    db.pragma("journal_mode = WAL");
    db.pragma("foreign_keys = ON");

    const schemaSql = fs.readFileSync(SCHEMA_PATH, "utf8");
    db.exec(schemaSql);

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
