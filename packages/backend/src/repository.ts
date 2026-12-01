import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import {
  type AppSettings,
  type BulkContactAction,
  type Contact,
  type ContactAuditEntry,
  type ContactInput,
  type ContactListQuery,
  type ContactSortField,
  DEFAULT_THEME,
  DEFAULT_ZOOM_FACTOR,
  type Folder,
  type FolderInput,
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
  validateContactInput,
} from '@cardium/shared';

interface ContactRow {
  uuid: string;
  folder_uuid: string | null;
  first_name: string;
  last_name: string;
  middle_name: string;
  birthday: string;
  email_private: string;
  email_work: string;
  phone_home: string;
  phone_work: string;
  phone_mobile: string;
  street: string;
  house_number: string;
  postal_code: string;
  city: string;
  notes: string;
  photo: string;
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

interface FolderRow {
  uuid: string;
  name: string;
  parent_uuid: string | null;
  sort_order: number;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

const SCALAR_CONTACT_FIELDS = [
  'first_name',
  'last_name',
  'middle_name',
  'birthday',
  'email_private',
  'email_work',
  'phone_home',
  'phone_work',
  'phone_mobile',
  'street',
  'house_number',
  'postal_code',
  'city',
  'notes',
] as const;

const SETTINGS_KEYS: readonly (keyof AppSettings)[] = [
  'setup_completed',
  'language',
  'theme',
  'zoom_factor',
  'sync_enabled',
  'sync_server_url',
  'sync_token',
  'sync_proxy_url',
  'sync_timeout_minutes',
  'server_auth_token',
  'last_sync_at',
  'last_sync_status',
  'last_sync_error',
];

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

function mapFolderRow(row: FolderRow): Folder {
  return {
    uuid: row.uuid,
    name: row.name,
    parent_uuid: row.parent_uuid ?? null,
    sort_order: Number(row.sort_order) || 0,
    created_at: row.created_at,
    updated_at: row.updated_at,
    deleted_at: row.deleted_at ?? null,
  };
}

function monotonicNow(previous?: string | null): string {
  const now = Date.now();
  if (previous) {
    const prevMs = Date.parse(previous);
    if (Number.isFinite(prevMs) && now <= prevMs) {
      return new Date(prevMs + 1).toISOString();
    }
  }
  return new Date(now).toISOString();
}

export class CardiumRepository {
  private readonly db: DatabaseSync;
  private txDepth = 0;

  constructor(db: DatabaseSync) {
    this.db = db;
  }

  private runInTransaction<T>(fn: () => T): T {
    if (this.txDepth > 0) {
      return fn();
    }
    this.db.exec('BEGIN IMMEDIATE');
    this.txDepth++;
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    } finally {
      this.txDepth--;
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
        const now = monotonicNow(existing.updated_at);
        this.db.prepare(`UPDATE tags SET deleted_at = NULL, updated_at = ? WHERE uuid = ?`).run(now, existing.uuid);
        return { tag: mapTagRow({ ...existing, deleted_at: null, updated_at: now }), created: true };
      }
      return { tag: mapTagRow(existing), created: false };
    }

    return { tag: this.createTag({ name: trimmed, color }), created: true };
  }

  createTag(rawInput: TagInput): Tag {
    const input = normalizeTagInput(rawInput);
    const existingActive = this.db
      .prepare(`SELECT * FROM tags WHERE LOWER(name) = LOWER(?) AND deleted_at IS NULL`)
      .get(input.name) as unknown as TagRow | undefined;
    if (existingActive) return mapTagRow(existingActive);

    const existingDeleted = this.db
      .prepare(`SELECT * FROM tags WHERE LOWER(name) = LOWER(?) AND deleted_at IS NOT NULL`)
      .get(input.name) as unknown as TagRow | undefined;

    if (existingDeleted) {
      const now = monotonicNow(existingDeleted.updated_at);
      this.db
        .prepare(`UPDATE tags SET name = ?, color = ?, deleted_at = NULL, updated_at = ? WHERE uuid = ?`)
        .run(input.name, input.color ?? '#5b8def', now, existingDeleted.uuid);
      return this.getTag(existingDeleted.uuid)!;
    }

    const now = new Date().toISOString();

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
    const now = monotonicNow(existing.updated_at);

    this.db
      .prepare(`UPDATE tags SET name = ?, color = ?, updated_at = ? WHERE uuid = ?`)
      .run(input.name, input.color ?? existing.color, now, uuid);

    return this.getTag(uuid);
  }

  deleteTag(uuid: string): boolean {
    const existing = this.getTag(uuid);
    if (!existing) return false;
    const now = monotonicNow(existing.updated_at);

    this.runInTransaction(() => {
      this.db.prepare(`DELETE FROM contact_tags WHERE tag_uuid = ?`).run(uuid);
      this.db.prepare(`UPDATE tags SET deleted_at = ?, updated_at = ? WHERE uuid = ?`).run(now, now, uuid);
    });

    return true;
  }

  // ---------- Folders ----------

  listFolders(includeDeleted = false): Folder[] {
    const sql = includeDeleted
      ? `SELECT * FROM folders ORDER BY sort_order ASC, name COLLATE NOCASE ASC`
      : `SELECT * FROM folders WHERE deleted_at IS NULL ORDER BY sort_order ASC, name COLLATE NOCASE ASC`;
    return (this.db.prepare(sql).all() as unknown as FolderRow[]).map(mapFolderRow);
  }

  getFolder(uuid: string): Folder | null {
    const row = this.db
      .prepare(`SELECT * FROM folders WHERE uuid = ? AND deleted_at IS NULL`)
      .get(uuid) as unknown as FolderRow | undefined;
    return row ? mapFolderRow(row) : null;
  }

  private resolveFolderUuid(value: string | null | undefined): string | null {
    if (!value) return null;
    return this.getFolder(value) ? value : null;
  }

  private getDescendantFolderUuids(uuid: string): string[] {
    const rows = this.db
      .prepare(
        `WITH RECURSIVE sub(uuid) AS (
           SELECT uuid FROM folders WHERE parent_uuid = ? AND deleted_at IS NULL
           UNION ALL
           SELECT f.uuid FROM folders f JOIN sub ON f.parent_uuid = sub.uuid WHERE f.deleted_at IS NULL
         )
         SELECT uuid FROM sub`,
      )
      .all(uuid) as unknown as { uuid: string }[];
    return rows.map((r) => r.uuid);
  }

  private nextFolderSortOrder(parentUuid: string | null): number {
    const row = this.db
      .prepare(
        `SELECT COALESCE(MAX(sort_order), -1) + 1 AS next
         FROM folders WHERE deleted_at IS NULL AND parent_uuid IS ?`,
      )
      .get(parentUuid) as unknown as { next: number };
    return Number(row.next) || 0;
  }

  private hasChildFolders(uuid: string): boolean {
    const row = this.db
      .prepare(`SELECT 1 AS found FROM folders WHERE parent_uuid = ? AND deleted_at IS NULL LIMIT 1`)
      .get(uuid) as unknown as { found?: number } | undefined;
    return Boolean(row?.found);
  }

  createFolder(name: string, parentUuid: string | null = null): Folder {
    let parent: string | null = null;
    if (parentUuid) {
      const parentFolder = this.getFolder(parentUuid);
      if (!parentFolder) {
        throw new Error('Parent folder not found.');
      }
      if (parentFolder.parent_uuid !== null) {
        throw new Error('Folders can be nested at most 2 levels deep.');
      }
      parent = parentFolder.uuid;
    }

    const now = new Date().toISOString();
    const uuid = randomUUID();

    this.db
      .prepare(
        `INSERT INTO folders (uuid, name, parent_uuid, sort_order, created_at, updated_at, deleted_at)
         VALUES (?, ?, ?, ?, ?, ?, NULL)`,
      )
      .run(uuid, name.trim(), parent, this.nextFolderSortOrder(parent), now, now);

    return this.getFolder(uuid)!;
  }

  /** Renames and/or moves a folder. Enforces max depth of 2 levels (root -> subfolder). */
  updateFolder(uuid: string, patch: FolderInput): Folder | null {
    const existing = this.getFolder(uuid);
    if (!existing) return null;

    let name = existing.name;
    let parent = existing.parent_uuid;
    let sortOrder = existing.sort_order;

    if (patch.name !== undefined && patch.name.trim()) {
      name = patch.name.trim();
    }

    if (patch.parent_uuid !== undefined) {
      let target: string | null = null;
      if (patch.parent_uuid) {
        const targetFolder = this.getFolder(patch.parent_uuid);
        if (!targetFolder) {
          throw new Error('Target folder not found.');
        }
        if (targetFolder.uuid === uuid || this.getDescendantFolderUuids(uuid).includes(targetFolder.uuid)) {
          throw new Error('A folder cannot be moved into itself or one of its subfolders.');
        }
        if (targetFolder.parent_uuid !== null) {
          throw new Error('Folders can be nested at most 2 levels deep.');
        }
        if (this.hasChildFolders(uuid)) {
          throw new Error('Folders with subfolders cannot be moved inside another folder (maximum depth is 2 levels).');
        }
        target = targetFolder.uuid;
      }
      if (target !== existing.parent_uuid) {
        parent = target;
        sortOrder = this.nextFolderSortOrder(target);
      }
    }

    if (name === existing.name && parent === existing.parent_uuid) {
      return existing;
    }

    this.db
      .prepare(`UPDATE folders SET name = ?, parent_uuid = ?, sort_order = ?, updated_at = ? WHERE uuid = ?`)
      .run(name, parent, sortOrder, monotonicNow(existing.updated_at), uuid);

    return this.getFolder(uuid);
  }

  /** Soft-deletes a folder. Its subfolders and contacts are moved to the folder's parent. */
  deleteFolder(uuid: string): boolean {
    const existing = this.getFolder(uuid);
    if (!existing) return false;

    const maxChildFolder = (
      this.db
        .prepare(`SELECT MAX(updated_at) AS max_ts FROM folders WHERE parent_uuid = ? AND deleted_at IS NULL`)
        .get(uuid) as unknown as { max_ts?: string | null } | undefined
    )?.max_ts;
    const maxChildContact = (
      this.db
        .prepare(`SELECT MAX(updated_at) AS max_ts FROM contacts WHERE folder_uuid = ? AND deleted_at IS NULL`)
        .get(uuid) as unknown as { max_ts?: string | null } | undefined
    )?.max_ts;
    const candidates = [existing.updated_at, maxChildFolder, maxChildContact].filter(
      (ts): ts is string => typeof ts === 'string' && ts.length > 0,
    );
    const maxPrev = candidates.sort().at(-1);
    const now = monotonicNow(maxPrev);

    this.runInTransaction(() => {
      this.db
        .prepare(`UPDATE folders SET parent_uuid = ?, updated_at = ? WHERE parent_uuid = ? AND deleted_at IS NULL`)
        .run(existing.parent_uuid, now, uuid);
      this.db
        .prepare(`UPDATE contacts SET folder_uuid = ?, updated_at = ? WHERE folder_uuid = ? AND deleted_at IS NULL`)
        .run(existing.parent_uuid, now, uuid);
      this.db.prepare(`UPDATE folders SET deleted_at = ?, updated_at = ? WHERE uuid = ?`).run(now, now, uuid);
    });

    return true;
  }

  /** Moves a contact into a folder (null = root). Does not create change history entries. */
  moveContactToFolder(contactUuid: string, folderUuid: string | null): Contact | null {
    const existing = this.getContact(contactUuid);
    if (!existing) return null;

    const target = folderUuid ? this.resolveFolderUuid(folderUuid) : null;
    if (folderUuid && !target) {
      throw new Error('Folder not found.');
    }
    if (existing.folder_uuid === target) return existing;

    this.db
      .prepare(`UPDATE contacts SET folder_uuid = ?, updated_at = ? WHERE uuid = ?`)
      .run(target, monotonicNow(existing.updated_at), contactUuid);

    return this.getContact(contactUuid);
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
    return rows.map(({ sync_rev: _rev, ...row }: ContactRow & { sync_rev?: number }) => ({
      ...row,
      email_private: row.email_private ?? '',
      email_work: row.email_work ?? '',
      photo: row.photo ?? '',
      folder_uuid: row.folder_uuid ?? null,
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

    if (query.folderUuid && query.folderUuid.trim()) {
      // Selected folder including all nested subfolders
      conditions.push(
        `c.folder_uuid IN (
          WITH RECURSIVE sub(uuid) AS (
            SELECT ?
            UNION ALL
            SELECT f.uuid FROM folders f JOIN sub ON f.parent_uuid = sub.uuid WHERE f.deleted_at IS NULL
          )
          SELECT uuid FROM sub
        )`,
      );
      params.push(query.folderUuid.trim());
    }

    if (query.search && query.search.trim()) {
      const terms = query.search.trim().split(/\s+/).filter(Boolean);

      for (const term of terms) {
        const pattern = `%${term}%`;
        conditions.push(`(
          c.first_name LIKE ? COLLATE NOCASE OR
          c.middle_name LIKE ? COLLATE NOCASE OR
          c.last_name LIKE ? COLLATE NOCASE OR
          (c.first_name || ' ' || c.last_name) LIKE ? COLLATE NOCASE OR
          c.email_private LIKE ? COLLATE NOCASE OR
          c.email_work LIKE ? COLLATE NOCASE OR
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
        for (let i = 0; i < 15; i++) params.push(pattern);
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

    const sql = `SELECT c.* FROM contacts c WHERE ${conditions.join(' AND ')} ORDER BY ${orderBySql}`;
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
    const folderUuid = this.resolveFolderUuid(input.folder_uuid ?? null);

    this.runInTransaction(() => {
      this.db
        .prepare(
          `INSERT INTO contacts (
            uuid, folder_uuid, first_name, last_name, middle_name, birthday,
            email_private, email_work,
            phone_home, phone_work, phone_mobile,
            street, house_number, postal_code, city, notes, photo,
            created_at, updated_at, deleted_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
        )
        .run(
          uuid,
          folderUuid,
          input.first_name,
          input.last_name,
          input.middle_name ?? '',
          input.birthday ?? '',
          input.email_private ?? '',
          input.email_work ?? '',
          input.phone_home ?? '',
          input.phone_work ?? '',
          input.phone_mobile ?? '',
          input.street ?? '',
          input.house_number ?? '',
          input.postal_code ?? '',
          input.city ?? '',
          input.notes ?? '',
          input.photo ?? '',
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
      .prepare(`SELECT uuid FROM tags WHERE uuid IN (${tagUuids.map(() => '?').join(',')}) AND deleted_at IS NULL`)
      .all(...tagUuids) as unknown as { uuid: string }[];

    const insertLink = this.db.prepare(`INSERT OR IGNORE INTO contact_tags (contact_uuid, tag_uuid) VALUES (?, ?)`);
    for (const tag of validTags) {
      insertLink.run(contactUuid, tag.uuid);
    }
  }

  /**
   * Updates a contact and records field-level change history.
   * Fields that were previously empty and are filled for the first time are NOT logged,
   * so the history only contains real replacements/removals of existing data.
   */
  updateContact(uuid: string, rawInput: ContactInput): Contact | null {
    const existing = this.getContact(uuid);
    if (!existing) return null;

    const input = normalizeContactInput(rawInput);
    const now = monotonicNow(existing.updated_at);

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
          if (oldVal !== '') {
            insertHistory.run(randomUUID(), uuid, field, oldVal, newVal, now);
          }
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
        if (oldTagNames !== '') {
          insertHistory.run(randomUUID(), uuid, 'tags', oldTagNames, newTagNames, now);
        }
      }

      const nextFolder =
        input.folder_uuid !== undefined ? this.resolveFolderUuid(input.folder_uuid) : existing.folder_uuid;
      if (nextFolder !== existing.folder_uuid) {
        hasAnyChange = true;
      }

      const nextPhoto = input.photo !== undefined ? input.photo : existing.photo;
      if (nextPhoto !== existing.photo) {
        hasAnyChange = true;
      }

      this.db
        .prepare(
          `UPDATE contacts SET
            folder_uuid = ?, first_name = ?, last_name = ?, middle_name = ?, birthday = ?,
            email_private = ?, email_work = ?,
            phone_home = ?, phone_work = ?, phone_mobile = ?,
            street = ?, house_number = ?, postal_code = ?, city = ?, notes = ?, photo = ?,
            updated_at = ?
          WHERE uuid = ?`,
        )
        .run(
          nextFolder,
          input.first_name,
          input.last_name,
          input.middle_name ?? '',
          input.birthday ?? '',
          input.email_private ?? '',
          input.email_work ?? '',
          input.phone_home ?? '',
          input.phone_work ?? '',
          input.phone_mobile ?? '',
          input.street ?? '',
          input.house_number ?? '',
          input.postal_code ?? '',
          input.city ?? '',
          input.notes ?? '',
          nextPhoto,
          hasAnyChange ? now : existing.updated_at,
          uuid,
        );
    });

    return this.getContact(uuid);
  }

  upsertContactFromImport(
    uuid: string | undefined,
    rawInput: ContactInput,
  ): { contact: Contact; action: 'imported' | 'updated' } {
    if (uuid) {
      const existingRow = this.db
        .prepare(`SELECT * FROM contacts WHERE uuid = ?`)
        .get(uuid) as unknown as ContactRow | undefined;

      if (existingRow) {
        if (existingRow.deleted_at !== null) {
          this.db
            .prepare(`UPDATE contacts SET deleted_at = NULL, updated_at = ? WHERE uuid = ?`)
            .run(monotonicNow(existingRow.updated_at), uuid);
        }
        const mergedInput: ContactInput =
          rawInput.photo === undefined ? { ...rawInput, photo: existingRow.photo ?? '' } : rawInput;
        return { contact: this.updateContact(uuid, mergedInput)!, action: 'updated' };
      }
    }

    return { contact: this.createContact(rawInput, uuid), action: 'imported' };
  }

  deleteContact(uuid: string): boolean {
    const existing = this.getContact(uuid);
    if (!existing) return false;
    const now = monotonicNow(existing.updated_at);
    this.db.prepare(`UPDATE contacts SET deleted_at = ?, updated_at = ? WHERE uuid = ?`).run(now, now, uuid);
    return true;
  }

  /** Performs a bulk folder move, tag add/remove, or soft-delete inside a single transaction. */
  applyBulkContactAction(req: BulkContactAction): { affected: number } {
    const uuids = Array.from(new Set(req.contact_uuids.filter((id) => typeof id === 'string' && id.trim())));
    if (uuids.length === 0) return { affected: 0 };

    return this.runInTransaction(() => {
      let affected = 0;

      if (req.action === 'move_folder') {
        const target = req.folder_uuid ? this.resolveFolderUuid(req.folder_uuid) : null;
        if (req.folder_uuid && !target) {
          throw new Error('Folder not found.');
        }
        const stmt = this.db.prepare(`UPDATE contacts SET folder_uuid = ?, updated_at = ? WHERE uuid = ?`);
        for (const uuid of uuids) {
          const existing = this.getContact(uuid);
          if (!existing || existing.folder_uuid === target) continue;
          stmt.run(target, monotonicNow(existing.updated_at), uuid);
          affected++;
        }
        return { affected };
      }

      if (req.action === 'add_tag' || req.action === 'remove_tag') {
        if (req.action === 'add_tag' && !this.getTag(req.tag_uuid)) {
          throw new Error('Tag not found.');
        }
        const insertLink = this.db.prepare(
          `INSERT OR IGNORE INTO contact_tags (contact_uuid, tag_uuid) VALUES (?, ?)`,
        );
        const deleteLink = this.db.prepare(
          `DELETE FROM contact_tags WHERE contact_uuid = ? AND tag_uuid = ?`,
        );
        const insertHistory = this.db.prepare(
          `INSERT INTO contact_history (uuid, contact_uuid, field_name, old_value, new_value, changed_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
        );
        const touchContact = this.db.prepare(`UPDATE contacts SET updated_at = ? WHERE uuid = ?`);

        for (const uuid of uuids) {
          const existing = this.getContact(uuid);
          if (!existing) continue;
          const oldTagNames = existing.tags
            .map((t) => t.name)
            .sort((a, b) => a.localeCompare(b))
            .join(', ');

          const res =
            req.action === 'add_tag'
              ? insertLink.run(uuid, req.tag_uuid)
              : deleteLink.run(uuid, req.tag_uuid);
          if (res.changes === 0) continue;

          const now = monotonicNow(existing.updated_at);
          const updatedTags = this.getTagsForContacts([uuid]).get(uuid) ?? [];
          const newTagNames = updatedTags
            .map((t) => t.name)
            .sort((a, b) => a.localeCompare(b))
            .join(', ');

          if (oldTagNames !== '' && oldTagNames !== newTagNames) {
            insertHistory.run(randomUUID(), uuid, 'tags', oldTagNames, newTagNames, now);
          }
          touchContact.run(now, uuid);
          affected++;
        }
        return { affected };
      }

      if (req.action === 'delete') {
        for (const uuid of uuids) {
          if (this.deleteContact(uuid)) affected++;
        }
        return { affected };
      }

      return { affected: 0 };
    });
  }

  /** Merges duplicate contacts into a single primary contact and soft-deletes the absorbed duplicates. */
  mergeContacts(primaryUuid: string, duplicateUuids: string[], rawMergedInput: ContactInput): Contact {
    const normalized = normalizeContactInput(rawMergedInput);
    const validation = validateContactInput(normalized);
    if (!validation.valid) {
      throw new Error(validation.error || 'Invalid contact input.');
    }

    const uniqueDuplicates = Array.from(
      new Set(duplicateUuids.filter((id) => typeof id === 'string' && id.trim() && id !== primaryUuid)),
    );
    if (uniqueDuplicates.length === 0) {
      throw new Error('At least one duplicate contact is required to merge.');
    }

    return this.runInTransaction(() => {
      const primary = this.getContact(primaryUuid);
      if (!primary) {
        throw new Error('Primary contact not found.');
      }

      const activeDuplicates = uniqueDuplicates.filter((id) => this.getContact(id) !== null);
      if (activeDuplicates.length === 0) {
        throw new Error('No active duplicate contacts found to merge.');
      }

      const updated = this.updateContact(primaryUuid, normalized)!;
      for (const dupUuid of activeDuplicates) {
        this.deleteContact(dupUuid);
      }
      return updated;
    });
  }

  getContactHistory(contactUuid: string): ContactAuditEntry[] {
    return this.db
      .prepare(
        `SELECT uuid, contact_uuid, field_name, old_value, new_value, changed_at
         FROM contact_history
         WHERE contact_uuid = ? AND deleted_at IS NULL
         ORDER BY changed_at DESC, rowid DESC`,
      )
      .all(contactUuid) as unknown as ContactAuditEntry[];
  }

  deleteContactHistoryEntry(contactUuid: string, entryUuid: string): boolean {
    const res = this.db
      .prepare(
        `UPDATE contact_history SET deleted_at = ?
         WHERE uuid = ? AND contact_uuid = ? AND deleted_at IS NULL`,
      )
      .run(new Date().toISOString(), entryUuid, contactUuid);
    return Number(res.changes) > 0;
  }

  clearContactHistory(contactUuid: string): number {
    const res = this.db
      .prepare(
        `UPDATE contact_history SET deleted_at = ?
         WHERE contact_uuid = ? AND deleted_at IS NULL`,
      )
      .run(new Date().toISOString(), contactUuid);
    return Number(res.changes) || 0;
  }

  clearAllHistory(): number {
    const res = this.db
      .prepare(`UPDATE contact_history SET deleted_at = ? WHERE deleted_at IS NULL`)
      .run(new Date().toISOString());
    return Number(res.changes) || 0;
  }

  getStats(): { contacts: number; folders: number; tags: number; history: number } {
    const count = (sql: string) => Number((this.db.prepare(sql).get() as unknown as { n: number }).n) || 0;
    return {
      contacts: count(`SELECT COUNT(*) AS n FROM contacts WHERE deleted_at IS NULL`),
      folders: count(`SELECT COUNT(*) AS n FROM folders WHERE deleted_at IS NULL`),
      tags: count(`SELECT COUNT(*) AS n FROM tags WHERE deleted_at IS NULL`),
      history: count(
        `SELECT COUNT(*) AS n FROM contact_history h
         JOIN contacts c ON c.uuid = h.contact_uuid
         WHERE c.deleted_at IS NULL AND h.deleted_at IS NULL`,
      ),
    };
  }

  // ---------- Settings ----------

  getSettings(): AppSettings {
    const rows = this.db.prepare(`SELECT key, value FROM settings`).all() as unknown as {
      key: string;
      value: string;
    }[];
    const map = new Map(rows.map((r) => [r.key, r.value]));

    const lang = map.get('language');
    const rawTheme = map.get('theme');
    const theme =
      rawTheme === 'dark' || rawTheme === 'trilium-dark' || rawTheme === 'system'
        ? 'standard-dark'
        : rawTheme === 'light' || rawTheme === 'trilium-light'
          ? 'standard-light'
          : isThemeMode(rawTheme)
            ? rawTheme
            : DEFAULT_THEME;
    const status = map.get('last_sync_status');
    const zoom = Number.parseFloat(map.get('zoom_factor') ?? String(DEFAULT_ZOOM_FACTOR));
    const timeout = Number.parseFloat(map.get('sync_timeout_minutes') ?? '2');

    return {
      setup_completed: map.get('setup_completed') === 'true',
      language: isLanguageCode(lang) ? lang : 'en',
      theme,
      zoom_factor: Number.isFinite(zoom) && zoom >= 0.5 && zoom <= 3 ? zoom : DEFAULT_ZOOM_FACTOR,
      sync_enabled: map.get('sync_enabled') === 'true',
      sync_server_url: map.get('sync_server_url') ?? '',
      sync_token: map.get('sync_token') ?? '',
      sync_proxy_url: map.get('sync_proxy_url') ?? '',
      sync_timeout_minutes: Number.isFinite(timeout) && timeout > 0 ? timeout : 2,
      server_auth_token: map.get('server_auth_token') ?? '',
      last_sync_at: map.get('last_sync_at') || null,
      last_sync_status: status === 'success' || status === 'error' ? status : 'idle',
      last_sync_error: map.get('last_sync_error') || null,
    };
  }

  updateSettings(patch: Partial<AppSettings>): AppSettings {
    const upsert = this.db.prepare(
      `INSERT INTO settings (key, value) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    );

    this.runInTransaction(() => {
      for (const key of SETTINGS_KEYS) {
        const value = patch[key];
        if (value === undefined) continue;
        const serialized =
          value === null ? '' : typeof value === 'boolean' ? (value ? 'true' : 'false') : String(value);
        upsert.run(key, serialized);
      }
    });

    return this.getSettings();
  }

  // ---------- Sync & Backup ----------

  /** Current local change revision (bumped by DB triggers on every insert/update of synced rows). */
  getSyncRev(): number {
    const row = this.db.prepare(`SELECT rev FROM sync_state WHERE id = 1`).get() as unknown as
      | { rev: number }
      | undefined;
    return Number(row?.rev) || 0;
  }

  /**
   * Returns the sync cursors for the given remote server. Cursors are bound to the server address,
   * so switching to another server automatically triggers a full (idempotent) resync.
   */
  getSyncCursors(serverUrl: string): { pullRev: number | null; pushRev: number } {
    const get = (key: string) =>
      (this.db.prepare(`SELECT value FROM settings WHERE key = ?`).get(key) as unknown as { value?: string } | undefined)
        ?.value ?? '';
    if (get('sync_cursor_server') !== serverUrl) {
      return { pullRev: null, pushRev: 0 };
    }
    const pull = get('sync_pull_rev');
    const push = Number.parseInt(get('sync_push_rev'), 10);
    return {
      pullRev: pull === '' ? null : Number.parseInt(pull, 10) || 0,
      pushRev: Number.isFinite(push) && push > 0 ? push : 0,
    };
  }

  setSyncCursors(serverUrl: string, cursors: { pullRev?: number | null; pushRev?: number }): void {
    const upsert = this.db.prepare(
      `INSERT INTO settings (key, value) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    );
    this.runInTransaction(() => {
      const current = this.getSyncCursors(serverUrl);
      upsert.run('sync_cursor_server', serverUrl);
      const pullRev = cursors.pullRev === undefined ? current.pullRev : cursors.pullRev;
      upsert.run('sync_pull_rev', pullRev === null ? '' : String(pullRev));
      upsert.run('sync_push_rev', String(cursors.pushRev ?? current.pushRev));
    });
  }

  /**
   * Returns all synced records changed since the given cursor.
   * `sinceRev` (change revision, preferred) takes precedence over the legacy `since` timestamp.
   */
  getSyncPullPayload(since?: string, sinceRev?: number): SyncPullResponse {
    const serverTime = new Date().toISOString();
    const serverRev = this.getSyncRev();
    const useRev = sinceRev !== undefined && Number.isFinite(sinceRev);

    const selectSince = <T>(table: string, column: string): T[] =>
      (useRev
        ? this.db.prepare(`SELECT * FROM ${table} WHERE sync_rev > ? ORDER BY ${column} ASC`).all(sinceRev!)
        : since
          ? this.db.prepare(`SELECT * FROM ${table} WHERE ${column} > ? ORDER BY ${column} ASC`).all(since)
          : this.db.prepare(`SELECT * FROM ${table} ORDER BY ${column} ASC`).all()) as unknown as T[];

    const folderRows = selectSince<FolderRow>('folders', 'updated_at');
    const tagRows = selectSince<TagRow>('tags', 'updated_at');
    const contactRows = selectSince<ContactRow & { sync_rev?: number }>('contacts', 'updated_at');
    const history = selectSince<ContactAuditEntry & { sync_rev?: number }>('contact_history', 'changed_at').map(
      ({ sync_rev: _rev, ...entry }) => ({
        ...entry,
        deleted_at: entry.deleted_at ?? null,
      }),
    );

    const contactUuids = contactRows.map((c) => c.uuid);
    const tagLinksMap = new Map<string, string[]>();
    if (contactUuids.length > 0) {
      const placeholders = contactUuids.map(() => '?').join(',');
      const links = this.db
        .prepare(`SELECT contact_uuid, tag_uuid FROM contact_tags WHERE contact_uuid IN (${placeholders})`)
        .all(...contactUuids) as unknown as { contact_uuid: string; tag_uuid: string }[];
      for (const link of links) {
        const list = tagLinksMap.get(link.contact_uuid) ?? [];
        list.push(link.tag_uuid);
        tagLinksMap.set(link.contact_uuid, list);
      }
    }

    const contacts: SyncContactRecord[] = contactRows.map(({ sync_rev: _rev, ...row }) => ({
      ...row,
      email_private: row.email_private ?? '',
      email_work: row.email_work ?? '',
      photo: row.photo ?? '',
      folder_uuid: row.folder_uuid ?? null,
      deleted_at: row.deleted_at ?? null,
      tag_uuids: tagLinksMap.get(row.uuid) ?? [],
    }));

    return {
      server_time: serverTime,
      server_rev: serverRev,
      folders: folderRows.map(mapFolderRow),
      tags: tagRows.map(mapTagRow),
      contacts,
      history,
    };
  }

  applySyncBatch(payload: SyncPushRequest): SyncPushResponse {
    const serverTime = new Date().toISOString();
    const applied = { folders: 0, tags: 0, contacts: 0, history: 0 };
    const revBefore = this.getSyncRev();

    this.runInTransaction(() => {
      // Folders (Last-Write-Wins)
      const getExistingFolder = this.db.prepare(`SELECT * FROM folders WHERE uuid = ?`);
      const insertFolder = this.db.prepare(
        `INSERT INTO folders (uuid, name, parent_uuid, sort_order, created_at, updated_at, deleted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      );
      const updateFolder = this.db.prepare(
        `UPDATE folders SET name = ?, parent_uuid = ?, sort_order = ?, updated_at = ?, deleted_at = ? WHERE uuid = ?`,
      );

      for (const incoming of payload.folders ?? []) {
        const existing = getExistingFolder.get(incoming.uuid) as unknown as FolderRow | undefined;
        if (!existing) {
          insertFolder.run(
            incoming.uuid,
            incoming.name,
            incoming.parent_uuid ?? null,
            Number(incoming.sort_order) || 0,
            incoming.created_at || serverTime,
            incoming.updated_at || serverTime,
            incoming.deleted_at ?? null,
          );
          applied.folders++;
        } else if (incoming.updated_at > existing.updated_at) {
          updateFolder.run(
            incoming.name,
            incoming.parent_uuid ?? null,
            Number(incoming.sort_order) || 0,
            incoming.updated_at,
            incoming.deleted_at ?? null,
            incoming.uuid,
          );
          applied.folders++;
        }
      }

      // Tags (Last-Write-Wins)
      const getExistingTag = this.db.prepare(`SELECT * FROM tags WHERE uuid = ?`);
      const insertTag = this.db.prepare(
        `INSERT INTO tags (uuid, name, color, is_default, created_at, updated_at, deleted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      );
      const updateTag = this.db.prepare(
        `UPDATE tags SET name = ?, color = ?, is_default = ?, updated_at = ?, deleted_at = ? WHERE uuid = ?`,
      );

      const deleteTagLinks = this.db.prepare(`DELETE FROM contact_tags WHERE tag_uuid = ?`);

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
          if (incomingTag.deleted_at) deleteTagLinks.run(incomingTag.uuid);
          applied.tags++;
        } else if (incomingTag.updated_at > existing.updated_at) {
          updateTag.run(
            incomingTag.name,
            incomingTag.color || existing.color,
            incomingTag.is_default ? 1 : existing.is_default,
            incomingTag.updated_at,
            incomingTag.deleted_at ?? null,
            incomingTag.uuid,
          );
          if (incomingTag.deleted_at) deleteTagLinks.run(incomingTag.uuid);
          applied.tags++;
        }
      }

      // Contacts (Last-Write-Wins)
      const getExistingContact = this.db.prepare(`SELECT * FROM contacts WHERE uuid = ?`);
      const insertContact = this.db.prepare(
        `INSERT INTO contacts (
          uuid, folder_uuid, first_name, last_name, middle_name, birthday,
          email_private, email_work,
          phone_home, phone_work, phone_mobile,
          street, house_number, postal_code, city, notes, photo,
          created_at, updated_at, deleted_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      const updateContact = this.db.prepare(
        `UPDATE contacts SET
          folder_uuid = ?, first_name = ?, last_name = ?, middle_name = ?, birthday = ?,
          email_private = ?, email_work = ?,
          phone_home = ?, phone_work = ?, phone_mobile = ?,
          street = ?, house_number = ?, postal_code = ?, city = ?, notes = ?, photo = ?,
          updated_at = ?, deleted_at = ?
        WHERE uuid = ?`,
      );

      for (const incoming of payload.contacts ?? []) {
        const existing = getExistingContact.get(incoming.uuid) as unknown as ContactRow | undefined;
        if (!existing) {
          insertContact.run(
            incoming.uuid,
            incoming.folder_uuid ?? null,
            incoming.first_name ?? '',
            incoming.last_name ?? '',
            incoming.middle_name ?? '',
            incoming.birthday ?? '',
            incoming.email_private ?? '',
            incoming.email_work ?? '',
            incoming.phone_home ?? '',
            incoming.phone_work ?? '',
            incoming.phone_mobile ?? '',
            incoming.street ?? '',
            incoming.house_number ?? '',
            incoming.postal_code ?? '',
            incoming.city ?? '',
            incoming.notes ?? '',
            incoming.photo ?? '',
            incoming.created_at || serverTime,
            incoming.updated_at || serverTime,
            incoming.deleted_at ?? null,
          );
          this.replaceContactTags(incoming.uuid, incoming.tag_uuids ?? []);
          applied.contacts++;
        } else if (incoming.updated_at > existing.updated_at) {
          updateContact.run(
            incoming.folder_uuid === undefined ? existing.folder_uuid : incoming.folder_uuid,
            incoming.first_name ?? '',
            incoming.last_name ?? '',
            incoming.middle_name ?? '',
            incoming.birthday ?? '',
            incoming.email_private === undefined ? existing.email_private : incoming.email_private,
            incoming.email_work === undefined ? existing.email_work : incoming.email_work,
            incoming.phone_home ?? '',
            incoming.phone_work ?? '',
            incoming.phone_mobile ?? '',
            incoming.street ?? '',
            incoming.house_number ?? '',
            incoming.postal_code ?? '',
            incoming.city ?? '',
            incoming.notes ?? '',
            incoming.photo === undefined ? existing.photo : incoming.photo,
            incoming.updated_at,
            incoming.deleted_at ?? null,
            incoming.uuid,
          );
          this.replaceContactTags(incoming.uuid, incoming.tag_uuids ?? []);
          applied.contacts++;
        }
      }

      // History (additive merge by UUID + sync-safe soft-delete tombstones)
      const checkContactExists = this.db.prepare(`SELECT 1 FROM contacts WHERE uuid = ?`);
      const getExistingHistory = this.db.prepare(`SELECT deleted_at FROM contact_history WHERE uuid = ?`);
      const insertHistory = this.db.prepare(
        `INSERT OR IGNORE INTO contact_history (uuid, contact_uuid, field_name, old_value, new_value, changed_at, deleted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      );
      const softDeleteHistory = this.db.prepare(`UPDATE contact_history SET deleted_at = ? WHERE uuid = ?`);

      for (const entry of payload.history ?? []) {
        if (!checkContactExists.get(entry.contact_uuid)) continue;
        const existing = getExistingHistory.get(entry.uuid) as unknown as { deleted_at: string | null } | undefined;
        if (!existing) {
          const res = insertHistory.run(
            entry.uuid,
            entry.contact_uuid,
            entry.field_name,
            entry.old_value ?? null,
            entry.new_value ?? null,
            entry.changed_at,
            entry.deleted_at ?? null,
          );
          if (res.changes > 0) applied.history++;
        } else if (entry.deleted_at && existing.deleted_at === null) {
          const res = softDeleteHistory.run(entry.deleted_at, entry.uuid);
          if (res.changes > 0) applied.history++;
        }
      }
    });

    return { server_time: serverTime, applied, server_rev_before: revBefore, server_rev: this.getSyncRev() };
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
