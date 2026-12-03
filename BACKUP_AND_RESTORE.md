# Drawme Database Backup and Restore Procedures

## Overview

Drawme uses SQLite (via `better-sqlite3`) with WAL journal mode. The database file is located at `DATABASE_PATH` (default: `./drawme.db`). A migration system with version tracking is now integrated into `backend/db/init.js`.

## Migration System

### Schema Version Tracking

A `schema_version` table tracks applied migrations:
- `version INTEGER PRIMARY KEY` — migration version number
- `description TEXT NOT NULL` — human-readable description
- `applied_at TEXT NOT NULL` — ISO timestamp when applied

### Current Migration

**v1** — `backend/db/migrations/001_add_ai_generation_columns.js`
- Adds `monthly_deduction`, `bonus_deduction`, `provider_called_at` columns to `ai_generations`
- Enforces `UNIQUE` constraint on `ai_generations.idempotency_key`
- Existing records receive safe defaults (`0` for deductions, `NULL` for `provider_called_at`)
- Duplicate `idempotency_key` values block migration; records are reported but NOT deleted

## Backup Procedure

### Automatic Backups

A backup is automatically created before any migration runs against an existing database file (not `:memory:`). The backup is saved as:

```
<database-path>.backup-<YYYY-MM-DDTHH-MM-SS-Z>
```

Example: `drawme.db.backup-2026-12-03T05-39-50-631Z`

The backup includes:
1. WAL checkpoint (`wal_checkpoint(TRUNCATE)`) to flush all data into the main `.db` file
2. Copy of the `.db` file
3. Copy of `-wal` and `-shm` files if present

Backup location: same directory as the database file.

### Manual Backup

To manually back up the database:

```bash
# Stop the server first to ensure no active connections
# Then copy the database file and WAL files:
cp drawme.db drawme.db.manual-backup-$(date +%Y%m%d-%H%M%S)
cp drawme.db-wal drawme.db-wal.manual-backup-$(date +%Y%m%d-%H%M%S)  # if exists
cp drawme.db-shm drawme.db-shm.manual-backup-$(date +%Y%m%d-%H%M%S)  # if exists
```

Or using the migration utility directly:

```javascript
const { initDb, DB_PATH } = require("./backend/db/init");
const { backupDatabase } = require("./backend/db/migrations/migrator");

const db = initDb();
const backupPath = backupDatabase(db, DB_PATH);
console.log("Backup created at:", backupPath);
db.close();
```

## Restore Procedure

### From Automatic Migration Backup

If a migration fails or you need to roll back:

1. Stop the Drawme server
2. Locate the most recent backup file:
   ```
   drawme.db.backup-<timestamp>
   drawme.db-wal.backup-<timestamp>  # if exists
   drawme.db-shm.backup-<timestamp>  # if exists
   ```
3. Copy the backup files over the current database:
   ```bash
   cp drawme.db.backup-<timestamp> drawme.db
   cp drawme.db-wal.backup-<timestamp> drawme.db-wal  # if exists
   cp drawme.db-shm.backup-<timestamp> drawme.db-shm  # if exists
   ```
4. Restart the server

### From Manual Backup

1. Stop the Drawme server
2. Copy backup files over the current database (same as above)
3. Restart the server

### Point-in-Time Recovery

SQLite WAL mode does not support point-in-time recovery. For production, schedule regular file-system-level backups of the database directory.

## Migration Safety Rules

1. **Never delete or recreate an existing database** — migrations are additive only
2. **Never reset user accounts, wallets, credit balances, or ledger history** — data is preserved
3. **Backup before migration** — automatic backup of existing database files before any migration
4. **Duplicate idempotency keys block migration** — migration stops and reports duplicates; no records are deleted
5. **Idempotent migrations** — already-applied migrations are skipped on re-init

## Troubleshooting

### Migration blocked by duplicate idempotency_keys

If migration v1 fails with "duplicate keys found", the output will list the duplicate keys. Resolve them manually (delete or update duplicate records), then re-run the migration. No records are deleted automatically.

### "schema_version table already exists"

This is expected on re-init; the migration system uses `CREATE TABLE IF NOT EXISTS`.

### Backup file not found

Backups are created in the same directory as `DATABASE_PATH`. Check the directory for `.backup-*` files.

## Files Changed

| File | Purpose |
|------|---------|
| `backend/db/migrations/migrator.js` | Migration runner: version tracking, backup, transaction management |
| `backend/db/migrations/001_add_ai_generation_columns.js` | Migration v1: new columns + UNIQUE constraint |
| `backend/db/init.js` | Wires migration into startup; auto-backup before migration |
| `backend/tests/migration.test.js` | 6 migration tests covering all scenarios |
