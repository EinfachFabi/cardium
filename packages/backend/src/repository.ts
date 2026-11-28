import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import {
  type AppSettings,
  type Contact,
  type ContactAuditEntry,
  type ContactInput,
  type ContactListQuery,
  type ContactSortField,
  isLanguageCode,
  isThemeMode,
  normalizeContactInput,
  normalizeTagInput,
  type SortDirection,
  type SyncContactRecord,
  type SyncPullResponse,
  type SyncPushRequest,
  type SyncPushResponse,
  type Tag,
  type TagInput,
} from '@cardium/shared';

interface ContactRow {
  uuid: string;
  first_name: string;
  last_name: string;
  middle_name: string;
  birthday: string;
  phone_home: string;
  phone_work: string;
  phone_mobile: string;
  street: string;
  house_number: string;
  postal_code: string;
  city: string;
  notes: string;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

interface TagRow {
  uuid: string;
  name: string;
  color: string;
  is_default: number;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

const SCALAR_CONTACT_FIELDS = [
  'first_name',
  'last_name',
  'middle_name',
  'birthday',
  'phone_home',
  'phone_work',
  'phone_mobile',
  'street',
  'house_number',
  'postal_code',
  'city',
  'notes',
] as const;

function mapTagRow(row: TagRow): Tag {
  return {
    uuid: row.uuid,
    name: row.name,
    color: row.color,
    is_default: Boolean(row.is_default),
    created_at: row.created_at,
    updated_at: row.updated_at,
    deleted_at: row.deleted_at ?? null,
  };
}

export class CardiumRepository {
  private readonly db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
  }

  private runInTransaction<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  // ---------- Tags ----------

  listTags(includeDeleted = false): Tag[] {
    const sql = includeDeleted
      ? `SELECT * FROM tags ORDER BY is_default DESC, name COLLATE NOCASE ASC`
      : `SELECT * FROM tags WHERE deleted_at IS NULL ORDER BY is_default DESC, name COLLATE NOCASE ASC`;
    const rows = this.db.prepare(sql).all() as unknown as TagRow[];
    return rows.map(mapTagRow);
  }

  getTag(uuid: string): Tag | null {
    const row = this.db
      .prepare(`SELECT * FROM tags WHERE uuid = ? AND deleted_at IS NULL`)
      .get(uuid) as unknown as TagRow | undefined;
    return row ? mapTagRow(row) : null;
  }

  findOrCreateTagByName(name: string, color = '#5b8def'): { tag: Tag; created: boolean } {
    const trimmed = name.trim();
    const existing = this.db
      .prepare(`SELECT * FROM tags WHERE LOWER(name) = LOWER(?)`)
      .get(trimmed) as unknown as TagRow | undefined;

    if (existing) {
      if (existing.deleted_at !== null) {
        const now = new Date().toISOString();
        this.db
          .prepare(`UPDATE tags SET deleted_at = NULL, updated_at = ? WHERE uuid = ?`)
          .run(now, existing.uuid);
        return {
          tag: mapTagRow({ ...existing, deleted_at: null, updated_at: now }),
          created: true,
        };
      }
      return { tag: mapTagRow(existing), created: false };
    }

    const tag = this.createTag({ name: trimmed, color });
    return { tag, created: true };
  }

  createTag(rawInput: TagInput): Tag {
    const input = normalizeTagInput(rawInput);
    const existingActive = this.db
      .prepare(`SELECT * FROM tags WHERE LOWER(name) = LOWER(?) AND deleted_at IS NULL`)
      .get(input.name) as unknown as TagRow | undefined;
    if (existingActive) {
      return mapTagRow(existingActive);
    }

    const existingDeleted = this.db
      .prepare(`SELECT * FROM tags WHERE LOWER(name) = LOWER(?) AND deleted_at IS NOT NULL`)
      .get(input.name) as unknown as TagRow | undefined;

    const now = new Date().toISOString();
    if (existingDeleted) {
      this.db
        .prepare(`UPDATE tags SET name = ?, color = ?, deleted_at = NULL, updated_at = ? WHERE uuid = ?`)
        .run(input.name, input.color ?? '#5b8def', now, existingDeleted.uuid);
      return this.getTag(existingDeleted.uuid)!;
    }

    const uuid = randomUUID();
    this.db
      .prepare(
        `INSERT INTO tags (uuid, name, color, is_default, created_at, updated_at, deleted_at)
         VALUES (?, ?, ?, 0, ?, ?, NULL)`,
      )
      .run(uuid, input.name, input.color ?? '#5b8def', now, now);

    return this.getTag(uuid)!;
  }

  updateTag(uuid: string, rawInput: TagInput): Tag | null {
    const existing = this.getTag(uuid);
    if (!existing) return null;
    const input = normalizeTagInput(rawInput);
    const now = new Date().toISOString();

    this.db
      .prepare(`UPDATE tags SET name = ?, color = ?, updated_at = ? WHERE uuid = ?`)
      .run(input.name, input.color ?? existing.color, now, uuid);

    return this.getTag(uuid);
  }

  deleteTag(uuid: string): boolean {
    const existing = this.getTag(uuid);
    if (!existing) return false;
    const now = new Date().toISOString();

    this.runInTransaction(() => {
      this.db.prepare(`DELETE FROM contact_tags WHERE tag_uuid = ?`).run(uuid);
      this.db
        .prepare(`UPDATE tags SET deleted_at = ?, updated_at = ? WHERE uuid = ?`)
        .run(now, now, uuid);
    });

    return true;
  }

  // ---------- Contacts ----------

  private getTagsForContacts(contactUuids: string[]): Map<string, Tag[]> {
    const map = new Map<string, Tag[]>();
    if (contactUuids.length === 0) return map;

    const placeholders = contactUuids.map(() => '?').join(',');
    const rows = this.db
      .prepare(
        `SELECT ct.contact_uuid, t.*
         FROM contact_tags ct
         JOIN tags t ON t.uuid = ct.tag_uuid
         WHERE ct.contact_uuid IN (${placeholders}) AND t.deleted_at IS NULL
         ORDER BY t.is_default DESC, t.name COLLATE NOCASE ASC`,
      )
      .all(...contactUuids) as unknown as (TagRow & { contact_uuid: string })[];

    for (const row of rows) {
      const list = map.get(row.contact_uuid) ?? [];
      list.push(mapTagRow(row));
      map.set(row.contact_uuid, list);
    }
    return map;
  }

  private mapContactRows(rows: ContactRow[]): Contact[] {
    const tagsMap = this.getTagsForContacts(rows.map((r) => r.uuid));
    return rows.map((row) => ({
      ...row,
      deleted_at: row.deleted_at ?? null,
      tags: tagsMap.get(row.uuid) ?? [],
    }));
  }

  listContacts(query: ContactListQuery = {}): Contact[] {
    const conditions: string[] = ['c.deleted_at IS NULL'];
    const params: (string | number)[] = [];

    if (query.tagUuid && query.tagUuid.trim()) {
      conditions.push(
        `EXISTS (
          SELECT 1 FROM contact_tags ct
          JOIN tags t ON t.uuid = ct.tag_uuid
          WHERE ct.contact_uuid = c.uuid AND ct.tag_uuid = ? AND t.deleted_at IS NULL
        )`,
      );
      params.push(query.tagUuid.trim());
    }

    if (query.search && query.search.trim()) {
      const terms = query.search
        .trim()
        .split(/\s+/)
        .filter(Boolean);

      for (const term of terms) {
        const pattern = `%${term}%`;
        conditions.push(`(
          c.first_name LIKE ? COLLATE NOCASE OR
          c.middle_name LIKE ? COLLATE NOCASE OR
          c.last_name LIKE ? COLLATE NOCASE OR
          (c.first_name || ' ' || c.last_name) LIKE ? COLLATE NOCASE OR
          c.phone_home LIKE ? COLLATE NOCASE OR
          c.phone_work LIKE ? COLLATE NOCASE OR
          c.phone_mobile LIKE ? COLLATE NOCASE OR
          c.street LIKE ? COLLATE NOCASE OR
          c.house_number LIKE ? COLLATE NOCASE OR
          c.postal_code LIKE ? COLLATE NOCASE OR
          c.city LIKE ? COLLATE NOCASE OR
          c.notes LIKE ? COLLATE NOCASE OR
          EXISTS (
            SELECT 1 FROM contact_tags ct2
            JOIN tags t2 ON t2.uuid = ct2.tag_uuid
            WHERE ct2.contact_uuid = c.uuid AND t2.deleted_at IS NULL AND t2.name LIKE ? COLLATE NOCASE
          )
        )`);
        for (let i = 0; i < 13; i++) {
          params.push(pattern);
        }
      }
    }

    const sortBy: ContactSortField = query.sortBy ?? 'last_name';
    const sortDir: SortDirection = query.sortDir === 'desc' ? 'desc' : 'asc';
    const dirSql = sortDir === 'desc' ? 'DESC' : 'ASC';

    let orderBySql: string;
    switch (sortBy) {
      case 'first_name':
        orderBySql = `c.first_name COLLATE NOCASE ${dirSql}, c.last_name COLLATE NOCASE ${dirSql}`;
        break;
      case 'city':
        orderBySql = `(c.city = '') ASC, c.city COLLATE NOCASE ${dirSql}, c.last_name COLLATE NOCASE ASC`;
        break;
      case 'birthday':
        orderBySql = `(c.birthday = '') ASC, c.birthday ${dirSql}, c.last_name COLLATE NOCASE ASC`;
        break;
      case 'updated_at':
        orderBySql = `c.updated_at ${dirSql}, c.last_name COLLATE NOCASE ASC`;
        break;
      case 'last_name':
      default:
        orderBySql = `(c.last_name = '') ASC, c.last_name COLLATE NOCASE ${dirSql}, c.first_name COLLATE NOCASE ${dirSql}`;
        break;
    }

    const sql = `
      SELECT c.*
      FROM contacts c
      WHERE ${conditions.join(' AND ')}
      ORDER BY ${orderBySql}
    `;

    const rows = this.db.prepare(sql).all(...params) as unknown as ContactRow[];
    return this.mapContactRows(rows);
  }

  getContact(uuid: string): Contact | null {
    const row = this.db
      .prepare(`SELECT * FROM contacts WHERE uuid = ? AND deleted_at IS NULL`)
      .get(uuid) as unknown as ContactRow | undefined;
    if (!row) return null;
    return this.mapContactRows([row])[0] ?? null;
  }

  createContact(rawInput: ContactInput, customUuid?: string): Contact {
    const input = normalizeContactInput(rawInput);
    const uuid = customUuid || randomUUID();
    const now = new Date().toISOString();

    this.runInTransaction(() => {
      this.db
        .prepare(
          `INSERT INTO contacts (
            uuid, first_name, last_name, middle_name, birthday,
            phone_home, phone_work, phone_mobile,
            street, house_number, postal_code, city, notes,
            created_at, updated_at, deleted_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
        )
        .run(
          uuid,
          input.first_name,
          input.last_name,
          input.middle_name ?? '',
          input.birthday ?? '',
          input.phone_home ?? '',
          input.phone_work ?? '',
          input.phone_mobile ?? '',
          input.street ?? '',
          input.house_number ?? '',
          input.postal_code ?? '',
          input.city ?? '',
          input.notes ?? '',
          now,
          now,
        );

      this.replaceContactTags(uuid, input.tag_uuids ?? []);
    });

    return this.getContact(uuid)!;
  }

  private replaceContactTags(contactUuid: string, tagUuids: string[]): void {
    this.db.prepare(`DELETE FROM contact_tags WHERE contact_uuid = ?`).run(contactUuid);
    if (tagUuids.length === 0) return;

    const validTags = this.db
      .prepare(
        `SELECT uuid FROM tags WHERE uuid IN (${tagUuids.map(() => '?').join(',')}) AND deleted_at IS NULL`,
      )
      .all(...tagUuids) as unknown as { uuid: string }[];

    const insertLink = this.db.prepare(
      `INSERT OR IGNORE INTO contact_tags (contact_uuid, tag_uuid) VALUES (?, ?)`,
    );
    for (const tag of validTags) {
      insertLink.run(contactUuid, tag.uuid);
    }
  }

  updateContact(uuid: string, rawInput: ContactInput): Contact | null {
    const existing = this.getContact(uuid);
    if (!existing) return null;

    const input = normalizeContactInput(rawInput);
    const now = new Date().toISOString();

    this.runInTransaction(() => {
      const insertHistory = this.db.prepare(
        `INSERT INTO contact_history (uuid, contact_uuid, field_name, old_value, new_value, changed_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      );

      let hasAnyChange = false;

      for (const field of SCALAR_CONTACT_FIELDS) {
        const oldVal = existing[field] ?? '';
        const newVal = input[field] ?? '';
        if (oldVal !== newVal) {
          hasAnyChange = true;
          insertHistory.run(randomUUID(), uuid, field, oldVal, newVal, now);
        }
      }

      const oldTagNames = existing.tags
        .map((t) => t.name)
        .sort((a, b) => a.localeCompare(b))
        .join(', ');

      this.replaceContactTags(uuid, input.tag_uuids ?? []);

      const updatedTags = this.getTagsForContacts([uuid]).get(uuid) ?? [];
      const newTagNames = updatedTags
        .map((t) => t.name)
        .sort((a, b) => a.localeCompare(b))
        .join(', ');

      if (oldTagNames !== newTagNames) {
        hasAnyChange = true;
        insertHistory.run(randomUUID(), uuid, 'tags', oldTagNames, newTagNames, now);
      }

      const nextUpdatedAt = hasAnyChange ? now : existing.updated_at;

      this.db
        .prepare(
          `UPDATE contacts SET
            first_name = ?, last_name = ?, middle_name = ?, birthday = ?,
            phone_home = ?, phone_work = ?, phone_mobile = ?,
            street = ?, house_number = ?, postal_code = ?, city = ?, notes = ?,
            updated_at = ?
          WHERE uuid = ?`,
        )
        .run(
          input.first_name,
          input.last_name,
          input.middle_name ?? '',
          input.birthday ?? '',
          input.phone_home ?? '',
          input.phone_work ?? '',
          input.phone_mobile ?? '',
          input.street ?? '',
          input.house_number ?? '',
          input.postal_code ?? '',
          input.city ?? '',
          input.notes ?? '',
          nextUpdatedAt,
          uuid,
        );
    });

    return this.getContact(uuid);
  }

  upsertContactFromImport(uuid: string | undefined, rawInput: ContactInput): {
    contact: Contact;
    action: 'imported' | 'updated';
  } {
    if (uuid) {
      const existingRow = this.db
        .prepare(`SELECT * FROM contacts WHERE uuid = ?`)
        .get(uuid) as unknown as ContactRow | undefined;

      if (existingRow) {
        if (existingRow.deleted_at !== null) {
          const now = new Date().toISOString();
          this.db
            .prepare(`UPDATE contacts SET deleted_at = NULL, updated_at = ? WHERE uuid = ?`)
            .run(now, uuid);
        }
        const updated = this.updateContact(uuid, rawInput)!;
        return { contact: updated, action: 'updated' };
      }
    }

    const created = this.createContact(rawInput, uuid);
    return { contact: created, action: 'imported' };
  }

  deleteContact(uuid: string): boolean {
    const existing = this.getContact(uuid);
    if (!existing) return false;
    const now = new Date().toISOString();

    this.db
      .prepare(`UPDATE contacts SET deleted_at = ?, updated_at = ? WHERE uuid = ?`)
      .run(now, now, uuid);

    return true;
  }

  getContactHistory(contactUuid: string): ContactAuditEntry[] {
    const rows = this.db
      .prepare(
        `SELECT uuid, contact_uuid, field_name, old_value, new_value, changed_at
         FROM contact_history
         WHERE contact_uuid = ?
         ORDER BY changed_at DESC, rowid DESC`,
      )
      .all(contactUuid) as unknown as ContactAuditEntry[];
    return rows;
  }

  // ---------- Settings ----------

  getSettings(): AppSettings {
    const rows = this.db
      .prepare(`SELECT key, value FROM settings`)
      .all() as unknown as { key: string; value: string }[];
    const map = new Map(rows.map((r) => [r.key, r.value]));

    const lang = map.get('language');
    const theme = map.get('theme');
    const status = map.get('last_sync_status');

    return {
      language: isLanguageCode(lang) ? lang : 'en',
      theme: isThemeMode(theme) ? theme : 'dark',
      sync_enabled: map.get('sync_enabled') === 'true',
      sync_server_url: map.get('sync_server_url') ?? '',
      sync_token: map.get('sync_token') ?? '',
      server_auth_token: map.get('server_auth_token') ?? '',
      last_sync_at: map.get('last_sync_at') || null,
      last_sync_status:
        status === 'success' || status === 'error' ? status : 'idle',
      last_sync_error: map.get('last_sync_error') || null,
    };
  }

  updateSettings(patch: Partial<AppSettings>): AppSettings {
    const upsert = this.db.prepare(
      `INSERT INTO settings (key, value) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    );

    this.runInTransaction(() => {
      if (patch.language !== undefined) upsert.run('language', patch.language);
      if (patch.theme !== undefined) upsert.run('theme', patch.theme);
      if (patch.sync_enabled !== undefined) {
        upsert.run('sync_enabled', patch.sync_enabled ? 'true' : 'false');
      }
      if (patch.sync_server_url !== undefined) {
        upsert.run('sync_server_url', patch.sync_server_url);
      }
      if (patch.sync_token !== undefined) {
        upsert.run('sync_token', patch.sync_token);
      }
      if (patch.server_auth_token !== undefined) {
        upsert.run('server_auth_token', patch.server_auth_token);
      }
      if (patch.last_sync_at !== undefined) {
        upsert.run('last_sync_at', patch.last_sync_at ?? '');
      }
      if (patch.last_sync_status !== undefined) {
        upsert.run('last_sync_status', patch.last_sync_status);
      }
      if (patch.last_sync_error !== undefined) {
        upsert.run('last_sync_error', patch.last_sync_error ?? '');
      }
    });

    return this.getSettings();
  }

  // ---------- Sync & Backup ----------

  getSyncPullPayload(since?: string): SyncPullResponse {
    const serverTime = new Date().toISOString();

    const tagRows = (
      since
        ? this.db.prepare(`SELECT * FROM tags WHERE updated_at > ? ORDER BY updated_at ASC`).all(since)
        : this.db.prepare(`SELECT * FROM tags ORDER BY updated_at ASC`).all()
    ) as unknown as TagRow[];

    const contactRows = (
      since
        ? this.db.prepare(`SELECT * FROM contacts WHERE updated_at > ? ORDER BY updated_at ASC`).all(since)
        : this.db.prepare(`SELECT * FROM contacts ORDER BY updated_at ASC`).all()
    ) as unknown as ContactRow[];

    const contactUuids = contactRows.map((c) => c.uuid);
    const tagLinksMap = new Map<string, string[]>();
    if (contactUuids.length > 0) {
      const placeholders = contactUuids.map(() => '?').join(',');
      const links = this.db
        .prepare(
          `SELECT contact_uuid, tag_uuid FROM contact_tags WHERE contact_uuid IN (${placeholders})`,
        )
        .all(...contactUuids) as unknown as { contact_uuid: string; tag_uuid: string }[];
      for (const link of links) {
        const list = tagLinksMap.get(link.contact_uuid) ?? [];
        list.push(link.tag_uuid);
        tagLinksMap.set(link.contact_uuid, list);
      }
    }

    const contacts: SyncContactRecord[] = contactRows.map((row) => ({
      ...row,
      deleted_at: row.deleted_at ?? null,
      tag_uuids: tagLinksMap.get(row.uuid) ?? [],
    }));

    const history = (
      since
        ? this.db
            .prepare(`SELECT * FROM contact_history WHERE changed_at > ? ORDER BY changed_at ASC`)
            .all(since)
        : this.db.prepare(`SELECT * FROM contact_history ORDER BY changed_at ASC`).all()
    ) as unknown as ContactAuditEntry[];

    return {
      server_time: serverTime,
      tags: tagRows.map(mapTagRow),
      contacts,
      history,
    };
  }

  applySyncBatch(payload: SyncPushRequest): SyncPushResponse {
    const serverTime = new Date().toISOString();
    let appliedTags = 0;
    let appliedContacts = 0;
    let appliedHistory = 0;

    this.runInTransaction(() => {
      const getExistingTag = this.db.prepare(`SELECT * FROM tags WHERE uuid = ?`);
      const insertTag = this.db.prepare(
        `INSERT INTO tags (uuid, name, color, is_default, created_at, updated_at, deleted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      );
      const updateTag = this.db.prepare(
        `UPDATE tags SET name = ?, color = ?, is_default = ?, updated_at = ?, deleted_at = ?
         WHERE uuid = ?`,
      );

      for (const incomingTag of payload.tags ?? []) {
        const existing = getExistingTag.get(incomingTag.uuid) as unknown as TagRow | undefined;
        if (!existing) {
          insertTag.run(
            incomingTag.uuid,
            incomingTag.name,
            incomingTag.color || '#5b8def',
            incomingTag.is_default ? 1 : 0,
            incomingTag.created_at || serverTime,
            incomingTag.updated_at || serverTime,
            incomingTag.deleted_at ?? null,
          );
          appliedTags++;
        } else if (incomingTag.updated_at > existing.updated_at) {
          updateTag.run(
            incomingTag.name,
            incomingTag.color || existing.color,
            incomingTag.is_default ? 1 : existing.is_default,
            incomingTag.updated_at,
            incomingTag.deleted_at ?? null,
            incomingTag.uuid,
          );
          appliedTags++;
        }
      }

      const getExistingContact = this.db.prepare(`SELECT * FROM contacts WHERE uuid = ?`);
      const insertContact = this.db.prepare(
        `INSERT INTO contacts (
          uuid, first_name, last_name, middle_name, birthday,
          phone_home, phone_work, phone_mobile,
          street, house_number, postal_code, city, notes,
          created_at, updated_at, deleted_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      const updateContact = this.db.prepare(
        `UPDATE contacts SET
          first_name = ?, last_name = ?, middle_name = ?, birthday = ?,
          phone_home = ?, phone_work = ?, phone_mobile = ?,
          street = ?, house_number = ?, postal_code = ?, city = ?, notes = ?,
          updated_at = ?, deleted_at = ?
        WHERE uuid = ?`,
      );

      for (const incoming of payload.contacts ?? []) {
        const existing = getExistingContact.get(incoming.uuid) as unknown as ContactRow | undefined;
        if (!existing) {
          insertContact.run(
            incoming.uuid,
            incoming.first_name ?? '',
            incoming.last_name ?? '',
            incoming.middle_name ?? '',
            incoming.birthday ?? '',
            incoming.phone_home ?? '',
            incoming.phone_work ?? '',
            incoming.phone_mobile ?? '',
            incoming.street ?? '',
            incoming.house_number ?? '',
            incoming.postal_code ?? '',
            incoming.city ?? '',
            incoming.notes ?? '',
            incoming.created_at || serverTime,
            incoming.updated_at || serverTime,
            incoming.deleted_at ?? null,
          );
          this.replaceContactTags(incoming.uuid, incoming.tag_uuids ?? []);
          appliedContacts++;
        } else if (incoming.updated_at > existing.updated_at) {
          updateContact.run(
            incoming.first_name ?? '',
            incoming.last_name ?? '',
            incoming.middle_name ?? '',
            incoming.birthday ?? '',
            incoming.phone_home ?? '',
            incoming.phone_work ?? '',
            incoming.phone_mobile ?? '',
            incoming.street ?? '',
            incoming.house_number ?? '',
            incoming.postal_code ?? '',
            incoming.city ?? '',
            incoming.notes ?? '',
            incoming.updated_at,
            incoming.deleted_at ?? null,
            incoming.uuid,
          );
          this.replaceContactTags(incoming.uuid, incoming.tag_uuids ?? []);
          appliedContacts++;
        }
      }

      const checkContactExists = this.db.prepare(`SELECT 1 FROM contacts WHERE uuid = ?`);
      const insertHistory = this.db.prepare(
        `INSERT OR IGNORE INTO contact_history (uuid, contact_uuid, field_name, old_value, new_value, changed_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      );

      for (const entry of payload.history ?? []) {
        if (!checkContactExists.get(entry.contact_uuid)) continue;
        const res = insertHistory.run(
          entry.uuid,
          entry.contact_uuid,
          entry.field_name,
          entry.old_value ?? null,
          entry.new_value ?? null,
          entry.changed_at,
        );
        if (res.changes > 0) {
          appliedHistory++;
        }
      }
    });

    return {
      server_time: serverTime,
      applied: {
        tags: appliedTags,
        contacts: appliedContacts,
        history: appliedHistory,
      },
    };
  }

  exportSqliteBackupBuffer(): Buffer {
    const tempDir = mkdtempSync(join(tmpdir(), 'cardium-backup-'));
    const backupFile = join(tempDir, 'cardium-backup.db');
    try {
      const escaped = backupFile.replace(/'/g, "''");
      this.db.exec(`VACUUM INTO '${escaped}'`);
      return readFileSync(backupFile);
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  }
}
