import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DEFAULT_TAG_UUIDS, DEFAULT_THEME, DEFAULT_ZOOM_FACTOR, normalizeServerUrl } from '@cardium/shared';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS tags (
  uuid       TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  color      TEXT NOT NULL DEFAULT '#5b8def',
  is_default INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
);

CREATE TABLE IF NOT EXISTS folders (
  uuid        TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  parent_uuid TEXT,
  sort_order  INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL,
  deleted_at  TEXT
);

CREATE TABLE IF NOT EXISTS contacts (
  uuid          TEXT PRIMARY KEY,
  folder_uuid   TEXT,
  first_name    TEXT NOT NULL DEFAULT '',
  last_name     TEXT NOT NULL DEFAULT '',
  middle_name   TEXT NOT NULL DEFAULT '',
  birthday      TEXT NOT NULL DEFAULT '',
  email_private TEXT NOT NULL DEFAULT '',
  email_work    TEXT NOT NULL DEFAULT '',
  phone_home    TEXT NOT NULL DEFAULT '',
  phone_work    TEXT NOT NULL DEFAULT '',
  phone_mobile  TEXT NOT NULL DEFAULT '',
  street        TEXT NOT NULL DEFAULT '',
  house_number  TEXT NOT NULL DEFAULT '',
  postal_code   TEXT NOT NULL DEFAULT '',
  city          TEXT NOT NULL DEFAULT '',
  notes         TEXT NOT NULL DEFAULT '',
  photo         TEXT NOT NULL DEFAULT '',
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL,
  deleted_at    TEXT
);

CREATE TABLE IF NOT EXISTS contact_tags (
  contact_uuid TEXT NOT NULL REFERENCES contacts(uuid) ON DELETE CASCADE,
  tag_uuid     TEXT NOT NULL REFERENCES tags(uuid) ON DELETE CASCADE,
  PRIMARY KEY (contact_uuid, tag_uuid)
);

CREATE TABLE IF NOT EXISTS contact_history (
  uuid         TEXT PRIMARY KEY,
  contact_uuid TEXT NOT NULL REFERENCES contacts(uuid) ON DELETE CASCADE,
  field_name   TEXT NOT NULL,
  old_value    TEXT,
  new_value    TEXT,
  changed_at   TEXT NOT NULL,
  deleted_at   TEXT
);

CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_contacts_name       ON contacts (last_name COLLATE NOCASE, first_name COLLATE NOCASE);
CREATE INDEX IF NOT EXISTS idx_contacts_updated_at ON contacts (updated_at);
CREATE INDEX IF NOT EXISTS idx_contacts_deleted_at ON contacts (deleted_at);
CREATE INDEX IF NOT EXISTS idx_tags_updated_at     ON tags (updated_at);
CREATE INDEX IF NOT EXISTS idx_history_contact     ON contact_history (contact_uuid, changed_at DESC);
CREATE INDEX IF NOT EXISTS idx_history_changed_at  ON contact_history (changed_at);
`;

const SEED_EPOCH = '2020-01-01T00:00:00.000Z';

/** Tables whose rows are exchanged during instance-to-instance sync. */
const SYNCED_TABLES = ['folders', 'tags', 'contacts', 'contact_history'] as const;

/**
 * Adds a monotonically increasing local change counter ("sync revision") to every synced row.
 *
 * Every INSERT/UPDATE bumps the global counter in `sync_state` and stamps the row with it (via triggers),
 * so sync cursors no longer depend on wall-clock timestamps of different machines. This makes the
 * bidirectional sync immune to clock skew between e.g. a Windows PC and a Docker host.
 */
function migrateSyncRevisions(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS sync_state (
      id  INTEGER PRIMARY KEY CHECK (id = 1),
      rev INTEGER NOT NULL
    );
    INSERT OR IGNORE INTO sync_state (id, rev) VALUES (1, 0);
  `);

  for (const table of SYNCED_TABLES) {
    const columns = db.prepare(`PRAGMA table_info(${table})`).all() as { name?: string }[];
    if (!columns.some((col) => col.name === 'sync_rev')) {
      db.exec(`ALTER TABLE ${table} ADD COLUMN sync_rev INTEGER NOT NULL DEFAULT 0;`);
      // Existing rows become part of the first revision so they are exchanged on the next sync
      db.exec(`
        UPDATE sync_state SET rev = MAX(rev, 1) WHERE id = 1;
        UPDATE ${table} SET sync_rev = 1;
      `);
    }

    db.exec(`
      CREATE INDEX IF NOT EXISTS idx_${table}_sync_rev ON ${table} (sync_rev);

      CREATE TRIGGER IF NOT EXISTS trg_${table}_sync_rev_insert AFTER INSERT ON ${table}
      BEGIN
        UPDATE sync_state SET rev = rev + 1 WHERE id = 1;
        UPDATE ${table} SET sync_rev = (SELECT rev FROM sync_state WHERE id = 1) WHERE rowid = NEW.rowid;
      END;

      CREATE TRIGGER IF NOT EXISTS trg_${table}_sync_rev_update AFTER UPDATE ON ${table}
      WHEN NEW.sync_rev = OLD.sync_rev
      BEGIN
        UPDATE sync_state SET rev = rev + 1 WHERE id = 1;
        UPDATE ${table} SET sync_rev = (SELECT rev FROM sync_state WHERE id = 1) WHERE rowid = NEW.rowid;
      END;
    `);
  }
}

function migrate(db: DatabaseSync, hadSettingsTable: boolean): void {
  const contactColumns = db.prepare('PRAGMA table_info(contacts)').all() as { name?: string }[];
  if (!contactColumns.some((col) => col.name === 'folder_uuid')) {
    db.exec('ALTER TABLE contacts ADD COLUMN folder_uuid TEXT;');
  }
  for (const col of ['email_private', 'email_work', 'photo'] as const) {
    if (!contactColumns.some((c) => c.name === col)) {
      db.exec(`ALTER TABLE contacts ADD COLUMN ${col} TEXT NOT NULL DEFAULT '';`);
    }
  }

  const historyColumns = db.prepare('PRAGMA table_info(contact_history)').all() as { name?: string }[];
  if (!historyColumns.some((col) => col.name === 'deleted_at')) {
    db.exec('ALTER TABLE contact_history ADD COLUMN deleted_at TEXT;');
  }

  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_contacts_folder     ON contacts (folder_uuid);
    CREATE INDEX IF NOT EXISTS idx_folders_parent      ON folders (parent_uuid);
    CREATE INDEX IF NOT EXISTS idx_folders_updated_at  ON folders (updated_at);
  `);

  // Migrate legacy theme names to Standard Dark / Standard Light
  db.prepare(
    `UPDATE settings SET value = 'standard-dark' WHERE key = 'theme' AND value IN ('dark', 'trilium-dark', 'system')`,
  ).run();
  db.prepare(
    `UPDATE settings SET value = 'standard-light' WHERE key = 'theme' AND value IN ('light', 'trilium-light')`,
  ).run();

  // One-time migration: rebase previous 125% default back to 100% (which renders at 110% base scale)
  const zoomRebased = db
    .prepare(`SELECT value FROM settings WHERE key = 'zoom_rebased_100_applied'`)
    .get() as { value?: string } | undefined;
  if (!zoomRebased) {
    db.prepare(`UPDATE settings SET value = ? WHERE key = 'zoom_factor' AND value = '1.25'`).run(
      String(DEFAULT_ZOOM_FACTOR),
    );
    db.prepare(`INSERT OR REPLACE INTO settings (key, value) VALUES ('zoom_rebased_100_applied', 'true')`).run();
  }

  migrateSyncRevisions(db);

  // One-time migration: allow tokenless direct sync unless CARDIUM_SYNC_TOKEN is explicitly configured
  const openSyncApplied = db
    .prepare(`SELECT value FROM settings WHERE key = 'open_sync_default_applied'`)
    .get() as { value?: string } | undefined;
  if (!openSyncApplied && !process.env.CARDIUM_SYNC_TOKEN?.trim()) {
    db.prepare(`UPDATE settings SET value = '' WHERE key = 'server_auth_token'`).run();
    db.prepare(`INSERT OR REPLACE INTO settings (key, value) VALUES ('open_sync_default_applied', 'true')`).run();
  }

  // One-time migration: existing populated or sync-configured databases should skip first-run onboarding
  if (hadSettingsTable) {
    const setupRow = db
      .prepare(`SELECT value FROM settings WHERE key = 'setup_completed'`)
      .get() as { value?: string } | undefined;
    if (!setupRow) {
      const contactsCount =
        Number((db.prepare(`SELECT COUNT(*) AS n FROM contacts WHERE deleted_at IS NULL`).get() as { n?: number } | undefined)?.n) || 0;
      const foldersCount =
        Number((db.prepare(`SELECT COUNT(*) AS n FROM folders WHERE deleted_at IS NULL`).get() as { n?: number } | undefined)?.n) || 0;
      const syncUrl =
        ((db.prepare(`SELECT value FROM settings WHERE key = 'sync_server_url'`).get() as { value?: string } | undefined)?.value ?? '').trim();
      const lastSync =
        ((db.prepare(`SELECT value FROM settings WHERE key = 'last_sync_at'`).get() as { value?: string } | undefined)?.value ?? '').trim();
      if (contactsCount > 0 || foldersCount > 0 || syncUrl !== '' || lastSync !== '') {
        db.prepare(`INSERT OR REPLACE INTO settings (key, value) VALUES ('setup_completed', 'true')`).run();
      }
    }
  }
}

function seedDefaults(db: DatabaseSync): void {
  const insertTag = db.prepare(`
    INSERT OR IGNORE INTO tags (uuid, name, color, is_default, created_at, updated_at, deleted_at)
    VALUES (?, ?, ?, 1, ?, ?, NULL)
  `);

  insertTag.run(DEFAULT_TAG_UUIDS.PRIVATE, 'Private', '#3b82f6', SEED_EPOCH, SEED_EPOCH);
  insertTag.run(DEFAULT_TAG_UUIDS.WORK, 'Work', '#f59e0b', SEED_EPOCH, SEED_EPOCH);

  const insertSetting = db.prepare(`INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)`);

  const envToken = process.env.CARDIUM_SYNC_TOKEN?.trim() ?? '';

  insertSetting.run('setup_completed', 'false');
  insertSetting.run('language', 'en');
  insertSetting.run('theme', DEFAULT_THEME);
  insertSetting.run('zoom_factor', String(DEFAULT_ZOOM_FACTOR));
  insertSetting.run('sync_enabled', 'false');
  insertSetting.run('sync_server_url', '');
  insertSetting.run('sync_token', '');
  insertSetting.run('sync_proxy_url', '');
  insertSetting.run('sync_timeout_minutes', '2');
  insertSetting.run('server_auth_token', envToken);
  insertSetting.run('last_sync_at', '');
  insertSetting.run('last_sync_status', 'idle');
  insertSetting.run('last_sync_error', '');

  if (envToken) {
    db.prepare(`UPDATE settings SET value = ? WHERE key = 'server_auth_token'`).run(envToken);
  }

  const envSyncUrl = normalizeServerUrl(process.env.CARDIUM_SYNC_SERVER_URL ?? '');
  if (envSyncUrl) {
    db.prepare(`UPDATE settings SET value = ? WHERE key = 'sync_server_url'`).run(envSyncUrl);
    db.prepare(`UPDATE settings SET value = 'true' WHERE key = 'sync_enabled'`).run();
  }
}

export function openDatabase(dbPath: string): DatabaseSync {
  if (dbPath !== ':memory:') {
    mkdirSync(dirname(dbPath), { recursive: true });
  }
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');
  const hadSettingsTable = Boolean(
    db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'settings'`).get(),
  );
  db.exec(SCHEMA);
  migrate(db, hadSettingsTable);
  seedDefaults(db);
  return db;
}

export type { DatabaseSync };
