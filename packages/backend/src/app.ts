import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import fastifyCors from '@fastify/cors';
import fastifyStatic from '@fastify/static';
import {
  APP_VERSION,
  type BulkContactAction,
  DEFAULT_UPDATE_REPO,
  findDuplicateGroups,
  type ImportSummary,
  isContactSortField,
  isSortDirection,
  type JsonBackupPayload,
  type MergeContactsRequest,
  normalizeContactInput,
  normalizeFolderInput,
  normalizeTagInput,
  type RuntimeMode,
  sanitizeSettingsPatch,
  type SyncPushRequest,
  type SystemInfo,
  validateContactInput,
  validateFolderName,
  validateTagInput,
} from '@cardium/shared';
import { registerCardDavRoutes } from './carddav.js';
import { type CsvFormat, parseContactsFromCsv, serializeContactsToCsv } from './csv.js';
import { type DatabaseSync, openDatabase } from './db.js';
import { ChangeHub } from './changeHub.js';
import { serializeBirthdaysToIcs } from './ics.js';
import { CardiumRepository } from './repository.js';
import { SyncService } from './syncService.js';
import { checkForUpdates } from './updateService.js';
import { parseVCards, serializeContactsToVCard, serializeContactToVCard } from './vcard.js';

export interface BuildServerOptions {
  dbPath?: string;
  db?: DatabaseSync;
  staticDir?: string;
  enableBackgroundSync?: boolean;
  logger?: boolean;
  /** How this instance is running (shown on the About page & used for update instructions). */
  runtime?: RuntimeMode;
  /** GitHub repository ("owner/name") used for update checks. */
  updateRepo?: string;
  /** Override for the GitHub API base URL (used by tests). */
  updateApiBase?: string;
}

export interface CardiumServer {
  app: FastifyInstance;
  db: DatabaseSync;
  repo: CardiumRepository;
  syncService: SyncService;
  close: () => Promise<void>;
}

function verifyBearerToken(req: FastifyRequest, reply: FastifyReply, expectedToken: string): boolean {
  // Open sync mode by default unless a server auth token (CARDIUM_SYNC_TOKEN) is configured
  if (!expectedToken) return true;
  const auth = req.headers.authorization ?? '';
  if (!auth.startsWith('Bearer ')) {
    reply.code(401).send({ error: 'Unauthorized: valid Bearer token required.' });
    return false;
  }
  if (auth.slice(7).trim() !== expectedToken) {
    reply.code(401).send({ error: 'Unauthorized: invalid sync token.' });
    return false;
  }
  return true;
}

/** Parses a non-negative integer revision query parameter (returns null if missing/invalid). */
function parseRevParam(value: string | undefined): number | null {
  if (value === undefined || value.trim() === '') return null;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : null;
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export async function buildCardiumServer(options: BuildServerOptions = {}): Promise<CardiumServer> {
  const db = options.db ?? openDatabase(options.dbPath ?? ':memory:');
  const ownsDb = !options.db;
  const repo = new CardiumRepository(db);
  const changeHub = new ChangeHub(() => repo.getSyncRev());
  const syncService = new SyncService(repo, { onStateChange: () => changeHub.notify() });

  const runtime: RuntimeMode =
    options.runtime ?? (process.env.CARDIUM_RUNTIME === 'docker' ? 'docker' : 'server');
  const updateRepo = options.updateRepo ?? process.env.CARDIUM_UPDATE_REPO?.trim() ?? DEFAULT_UPDATE_REPO;
  const updateApiBase = options.updateApiBase ?? process.env.CARDIUM_UPDATE_API_BASE?.trim() ?? undefined;

  const app = Fastify({
    logger: options.logger ?? false,
    bodyLimit: 25 * 1024 * 1024,
  });

  await app.register(fastifyCors, {
    origin: true,
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS', 'PROPFIND', 'REPORT'],
  });

  registerCardDavRoutes(app, repo);

  // Push local changes to the configured sync server right away (debounced live sync)
  const triggerBackgroundSync = () => {
    syncService.requestSync();
  };

  // Wake up live-sync long-polls (remote instances & UI) after every potentially mutating request,
  // including CardDAV writes from phones.
  const READ_ONLY_METHODS = new Set(['GET', 'HEAD', 'OPTIONS', 'PROPFIND', 'REPORT']);
  app.addHook('onResponse', async (req, reply) => {
    if (READ_ONLY_METHODS.has(req.method)) return;
    changeHub.notify();
    // CardDAV writes (phones) should also be pushed live to the upstream sync server
    if (req.url.startsWith('/carddav') && reply.statusCode < 400) triggerBackgroundSync();
  });

  const waitForChanges = async (
    reply: FastifyReply,
    sinceRev: number,
    sinceVersion: number | undefined,
    rawTimeout: string | undefined,
  ) => {
    const requested = Number.parseInt(rawTimeout ?? '', 10);
    const timeoutMs = Number.isFinite(requested) ? Math.min(Math.max(requested, 0), 55_000) : 25_000;
    const controller = new AbortController();
    const onClose = () => controller.abort();
    reply.raw.once('close', onClose);
    try {
      return await changeHub.wait(sinceRev, sinceVersion, timeoutMs, controller.signal);
    } finally {
      reply.raw.off('close', onClose);
    }
  };

  app.get('/api/health', async () => ({
    status: 'ok',
    app: 'cardium-address-book',
    version: APP_VERSION,
    timestamp: new Date().toISOString(),
  }));

  // ---------- System / Updates ----------

  app.get('/api/system/info', async () => {
    const stats = repo.getStats();
    const info: SystemInfo = {
      app: 'cardium-address-book',
      version: APP_VERSION,
      runtime,
      platform: process.platform,
      arch: process.arch,
      node_version: process.versions.node,
      contacts_count: stats.contacts,
      folders_count: stats.folders,
      tags_count: stats.tags,
      history_count: stats.history,
      update_repo: updateRepo,
    };
    return info;
  });

  app.get('/api/system/update-check', async () => {
    const settings = repo.getSettings();
    return checkForUpdates({
      repo: updateRepo,
      apiBase: updateApiBase,
      proxyUrl: settings.sync_proxy_url || undefined,
      timeoutMs: Math.min(settings.sync_timeout_minutes * 60_000, 60_000),
    });
  });

  // ---------- Contacts ----------

  app.get<{
    Querystring: { search?: string; tagUuid?: string; folderUuid?: string; sortBy?: string; sortDir?: string };
  }>('/api/contacts', async (req) => {
    const contacts = repo.listContacts({
      search: req.query.search,
      tagUuid: req.query.tagUuid,
      folderUuid: req.query.folderUuid,
      sortBy: isContactSortField(req.query.sortBy) ? req.query.sortBy : 'last_name',
      sortDir: isSortDirection(req.query.sortDir) ? req.query.sortDir : 'asc',
    });
    return { contacts };
  });

  app.get('/api/contacts/duplicates', async () => {
    return { groups: findDuplicateGroups(repo.listContacts()) };
  });

  app.post('/api/contacts/bulk', async (req, reply) => {
    const body = (req.body ?? {}) as Partial<BulkContactAction> & { contact_uuids?: unknown };
    if (!Array.isArray(body.contact_uuids) || body.contact_uuids.length === 0) {
      return reply.code(400).send({ error: 'contact_uuids must be a non-empty array.' });
    }
    const uuids = body.contact_uuids.filter((id): id is string => typeof id === 'string' && id.trim().length > 0);
    if (uuids.length === 0) {
      return reply.code(400).send({ error: 'No valid contact UUIDs provided.' });
    }

    try {
      let actionPayload: BulkContactAction;
      if (body.action === 'move_folder') {
        const folderUuid =
          typeof (body as { folder_uuid?: unknown }).folder_uuid === 'string' &&
          (body as { folder_uuid: string }).folder_uuid.trim()
            ? (body as { folder_uuid: string }).folder_uuid.trim()
            : null;
        actionPayload = { action: 'move_folder', contact_uuids: uuids, folder_uuid: folderUuid };
      } else if (body.action === 'add_tag' || body.action === 'remove_tag') {
        const tagUuid = typeof (body as { tag_uuid?: unknown }).tag_uuid === 'string'
          ? (body as { tag_uuid: string }).tag_uuid.trim()
          : '';
        if (!tagUuid) return reply.code(400).send({ error: 'tag_uuid is required.' });
        actionPayload = { action: body.action, contact_uuids: uuids, tag_uuid: tagUuid };
      } else if (body.action === 'delete') {
        actionPayload = { action: 'delete', contact_uuids: uuids };
      } else {
        return reply.code(400).send({ error: 'Unsupported bulk action.' });
      }

      const result = repo.applyBulkContactAction(actionPayload);
      if (result.affected > 0) triggerBackgroundSync();
      return result;
    } catch (err) {
      return reply.code(400).send({ error: errorMessage(err) });
    }
  });

  app.post('/api/contacts/merge', async (req, reply) => {
    const body = (req.body ?? {}) as Partial<MergeContactsRequest>;
    if (typeof body.primary_uuid !== 'string' || !body.primary_uuid.trim()) {
      return reply.code(400).send({ error: 'primary_uuid is required.' });
    }
    if (!Array.isArray(body.duplicate_uuids) || body.duplicate_uuids.length === 0) {
      return reply.code(400).send({ error: 'duplicate_uuids must be a non-empty array.' });
    }
    if (!body.merged_input || typeof body.merged_input !== 'object') {
      return reply.code(400).send({ error: 'merged_input is required.' });
    }

    try {
      const contact = repo.mergeContacts(body.primary_uuid.trim(), body.duplicate_uuids, body.merged_input);
      triggerBackgroundSync();
      return { contact, history: repo.getContactHistory(contact.uuid) };
    } catch (err) {
      return reply.code(400).send({ error: errorMessage(err) });
    }
  });

  app.post('/api/contacts/export/vcard', async (req, reply) => {
    const body = (req.body ?? {}) as { uuids?: unknown; version?: unknown };
    const version = body.version === '4.0' ? '4.0' : '3.0';
    let contacts = repo.listContacts();
    if (Array.isArray(body.uuids) && body.uuids.length > 0) {
      const allowed = new Set(body.uuids.filter((id): id is string => typeof id === 'string'));
      contacts = contacts.filter((c) => allowed.has(c.uuid));
    }
    const content = serializeContactsToVCard(contacts, version);
    return reply
      .header('Content-Disposition', `attachment; filename="cardium-selected-contacts-v${version}.vcf"`)
      .type('text/vcard; charset=utf-8')
      .send(content);
  });

  app.get<{ Querystring: { token?: string } }>('/api/birthdays.ics', async (req, reply) => {
    const expectedToken = repo.getSettings().server_auth_token;
    if (expectedToken) {
      const queryToken = req.query.token?.trim() ?? '';
      const auth = req.headers.authorization ?? '';
      let authorized = queryToken === expectedToken;
      if (!authorized && auth.startsWith('Bearer ')) {
        authorized = auth.slice(7).trim() === expectedToken;
      } else if (!authorized && auth.startsWith('Basic ')) {
        const decoded = Buffer.from(auth.slice(6).trim(), 'base64').toString('utf8');
        const colonIdx = decoded.indexOf(':');
        const password = colonIdx >= 0 ? decoded.slice(colonIdx + 1) : decoded;
        authorized = password === expectedToken;
      }
      if (!authorized) {
        return reply
          .header('WWW-Authenticate', 'Basic realm="Cardium Birthdays"')
          .code(401)
          .send('Unauthorized');
      }
    }

    const ics = serializeBirthdaysToIcs(repo.listContacts());
    return reply
      .header('Content-Disposition', 'inline; filename="cardium-birthdays.ics"')
      .type('text/calendar; charset=utf-8')
      .send(ics);
  });

  app.get<{ Params: { uuid: string } }>('/api/contacts/:uuid', async (req, reply) => {
    const contact = repo.getContact(req.params.uuid);
    if (!contact) return reply.code(404).send({ error: 'Contact not found.' });
    return { contact, history: repo.getContactHistory(req.params.uuid) };
  });

  app.get<{ Params: { uuid: string } }>('/api/contacts/:uuid/history', async (req, reply) => {
    if (!repo.getContact(req.params.uuid)) return reply.code(404).send({ error: 'Contact not found.' });
    return { history: repo.getContactHistory(req.params.uuid) };
  });

  app.delete<{ Params: { uuid: string; entryUuid: string } }>(
    '/api/contacts/:uuid/history/:entryUuid',
    async (req, reply) => {
      if (!repo.getContact(req.params.uuid)) return reply.code(404).send({ error: 'Contact not found.' });
      if (!repo.deleteContactHistoryEntry(req.params.uuid, req.params.entryUuid)) {
        return reply.code(404).send({ error: 'History entry not found.' });
      }
      triggerBackgroundSync();
      return { history: repo.getContactHistory(req.params.uuid) };
    },
  );

  app.delete<{ Params: { uuid: string } }>('/api/contacts/:uuid/history', async (req, reply) => {
    if (!repo.getContact(req.params.uuid)) return reply.code(404).send({ error: 'Contact not found.' });
    const deleted = repo.clearContactHistory(req.params.uuid);
    if (deleted > 0) triggerBackgroundSync();
    return { deleted, history: [] };
  });

  app.delete('/api/history', async () => {
    const deleted = repo.clearAllHistory();
    if (deleted > 0) triggerBackgroundSync();
    return { deleted };
  });

  app.get<{ Params: { uuid: string }; Querystring: { version?: string } }>(
    '/api/contacts/:uuid/export/vcard',
    async (req, reply) => {
      const contact = repo.getContact(req.params.uuid);
      if (!contact) return reply.code(404).send({ error: 'Contact not found.' });
      const version = req.query.version === '4.0' ? '4.0' : '3.0';
      const vcf = serializeContactToVCard(contact, version) + '\r\n';
      const safeName =
        [contact.first_name, contact.last_name]
          .filter(Boolean)
          .join('-')
          .replace(/[^a-zA-Z0-9_-]+/g, '_') || 'contact';

      return reply
        .header('Content-Disposition', `attachment; filename="${safeName}.vcf"`)
        .type('text/vcard; charset=utf-8')
        .send(vcf);
    },
  );

  app.post('/api/contacts', async (req, reply) => {
    const normalized = normalizeContactInput((req.body ?? {}) as Record<string, unknown>);
    const validation = validateContactInput(normalized);
    if (!validation.valid) return reply.code(400).send({ error: validation.error });

    const contact = repo.createContact(normalized);
    triggerBackgroundSync();
    return reply.code(201).send({ contact, history: [] });
  });

  app.put<{ Params: { uuid: string } }>('/api/contacts/:uuid', async (req, reply) => {
    const normalized = normalizeContactInput((req.body ?? {}) as Record<string, unknown>);
    const validation = validateContactInput(normalized);
    if (!validation.valid) return reply.code(400).send({ error: validation.error });

    const updated = repo.updateContact(req.params.uuid, normalized);
    if (!updated) return reply.code(404).send({ error: 'Contact not found.' });

    triggerBackgroundSync();
    return { contact: updated, history: repo.getContactHistory(req.params.uuid) };
  });

  app.put<{ Params: { uuid: string } }>('/api/contacts/:uuid/folder', async (req, reply) => {
    const body = (req.body ?? {}) as { folder_uuid?: unknown };
    const folderUuid = typeof body.folder_uuid === 'string' && body.folder_uuid.trim() ? body.folder_uuid : null;
    try {
      const contact = repo.moveContactToFolder(req.params.uuid, folderUuid);
      if (!contact) return reply.code(404).send({ error: 'Contact not found.' });
      triggerBackgroundSync();
      return { contact };
    } catch (err) {
      return reply.code(400).send({ error: errorMessage(err) });
    }
  });

  app.delete<{ Params: { uuid: string } }>('/api/contacts/:uuid', async (req, reply) => {
    if (!repo.deleteContact(req.params.uuid)) return reply.code(404).send({ error: 'Contact not found.' });
    triggerBackgroundSync();
    return reply.code(204).send();
  });

  // ---------- Folders ----------

  app.get('/api/folders', async () => ({ folders: repo.listFolders() }));

  app.post('/api/folders', async (req, reply) => {
    const input = normalizeFolderInput((req.body ?? {}) as Record<string, unknown>);
    const validation = validateFolderName(input.name ?? '');
    if (!validation.valid) return reply.code(400).send({ error: validation.error });

    try {
      const folder = repo.createFolder(input.name!, input.parent_uuid ?? null);
      triggerBackgroundSync();
      return reply.code(201).send({ folder });
    } catch (err) {
      return reply.code(400).send({ error: errorMessage(err) });
    }
  });

  app.put<{ Params: { uuid: string } }>('/api/folders/:uuid', async (req, reply) => {
    const input = normalizeFolderInput((req.body ?? {}) as Record<string, unknown>);
    if (input.name !== undefined) {
      const validation = validateFolderName(input.name);
      if (!validation.valid) return reply.code(400).send({ error: validation.error });
    }
    try {
      const folder = repo.updateFolder(req.params.uuid, input);
      if (!folder) return reply.code(404).send({ error: 'Folder not found.' });
      triggerBackgroundSync();
      return { folder };
    } catch (err) {
      return reply.code(400).send({ error: errorMessage(err) });
    }
  });

  app.delete<{ Params: { uuid: string } }>('/api/folders/:uuid', async (req, reply) => {
    if (!repo.deleteFolder(req.params.uuid)) return reply.code(404).send({ error: 'Folder not found.' });
    triggerBackgroundSync();
    return reply.code(204).send();
  });

  // ---------- Tags ----------

  app.get('/api/tags', async () => ({ tags: repo.listTags() }));

  app.post('/api/tags', async (req, reply) => {
    const normalized = normalizeTagInput((req.body ?? {}) as Record<string, unknown>);
    const validation = validateTagInput(normalized);
    if (!validation.valid) return reply.code(400).send({ error: validation.error });

    const tag = repo.createTag(normalized);
    triggerBackgroundSync();
    return reply.code(201).send({ tag });
  });

  app.put<{ Params: { uuid: string } }>('/api/tags/:uuid', async (req, reply) => {
    const normalized = normalizeTagInput((req.body ?? {}) as Record<string, unknown>);
    const validation = validateTagInput(normalized);
    if (!validation.valid) return reply.code(400).send({ error: validation.error });

    const updated = repo.updateTag(req.params.uuid, normalized);
    if (!updated) return reply.code(404).send({ error: 'Tag not found.' });
    triggerBackgroundSync();
    return { tag: updated };
  });

  app.delete<{ Params: { uuid: string } }>('/api/tags/:uuid', async (req, reply) => {
    if (!repo.deleteTag(req.params.uuid)) return reply.code(404).send({ error: 'Tag not found.' });
    triggerBackgroundSync();
    return reply.code(204).send();
  });

  // ---------- Settings ----------

  app.get('/api/settings', async () => ({ settings: repo.getSettings() }));

  app.put('/api/settings', async (req) => {
    const patch = sanitizeSettingsPatch((req.body ?? {}) as Record<string, unknown>);
    const before = repo.getSettings();
    const settings = repo.updateSettings(patch);
    if (
      before.sync_server_url !== settings.sync_server_url ||
      before.sync_token !== settings.sync_token ||
      before.sync_proxy_url !== settings.sync_proxy_url
    ) {
      syncService.onSettingsChanged();
    }
    return { settings };
  });

  app.post('/api/settings/regenerate-server-token', async () => {
    return { settings: repo.updateSettings({ server_auth_token: randomBytes(24).toString('hex') }) };
  });

  // ---------- Import / Export & Backup ----------

  const importParsedContacts = (
    items: { uuid?: string; input: Record<string, unknown> | object; tagNames: string[] }[],
  ): ImportSummary => {
    const summary: ImportSummary = { imported: 0, updated: 0, skipped: 0, tagsCreated: 0 };
    for (const item of items) {
      const tagUuids: string[] = [];
      for (const tagName of item.tagNames) {
        const { tag, created } = repo.findOrCreateTagByName(tagName);
        if (created) summary.tagsCreated++;
        tagUuids.push(tag.uuid);
      }

      const normalized = normalizeContactInput({ ...(item.input as Record<string, unknown>), tag_uuids: tagUuids });
      if (!validateContactInput(normalized).valid) {
        summary.skipped++;
        continue;
      }

      const res = repo.upsertContactFromImport(item.uuid, normalized);
      if (res.action === 'imported') summary.imported++;
      else summary.updated++;
    }
    return summary;
  };

  app.get<{ Querystring: { version?: string; uuids?: string } }>('/api/export/vcard', async (req, reply) => {
    const version = req.query.version === '4.0' ? '4.0' : '3.0';
    let contacts = repo.listContacts();
    if (req.query.uuids && req.query.uuids.trim()) {
      const allowed = new Set(req.query.uuids.split(',').map((s) => s.trim()).filter(Boolean));
      contacts = contacts.filter((c) => allowed.has(c.uuid));
    }
    const content = serializeContactsToVCard(contacts, version);
    return reply
      .header('Content-Disposition', `attachment; filename="cardium-contacts-v${version}.vcf"`)
      .type('text/vcard; charset=utf-8')
      .send(content);
  });

  app.post('/api/import/vcard', async (req, reply) => {
    const body = (req.body ?? {}) as { content?: unknown };
    if (typeof body.content !== 'string' || !body.content.trim()) {
      return reply.code(400).send({ error: 'vCard content is required.' });
    }
    const summary = importParsedContacts(parseVCards(body.content));
    triggerBackgroundSync();
    return { summary };
  });

  app.get<{ Querystring: { format?: string } }>('/api/export/csv', async (req, reply) => {
    const format: CsvFormat = req.query.format === 'google' ? 'google' : 'cardium';
    const content = serializeContactsToCsv(repo.listContacts(), format);
    const filename = format === 'google' ? 'cardium-google-contacts.csv' : 'cardium-contacts.csv';
    return reply
      .header('Content-Disposition', `attachment; filename="${filename}"`)
      .type('text/csv; charset=utf-8')
      .send(content);
  });

  app.post('/api/import/csv', async (req, reply) => {
    const body = (req.body ?? {}) as { content?: unknown };
    if (typeof body.content !== 'string' || !body.content.trim()) {
      return reply.code(400).send({ error: 'CSV content is required.' });
    }
    const summary = importParsedContacts(parseContactsFromCsv(body.content));
    triggerBackgroundSync();
    return { summary };
  });

  app.get('/api/export/json', async (_req, reply) => {
    const fullDump = repo.getSyncPullPayload();
    const payload: JsonBackupPayload = {
      format: 'cardium-backup',
      version: 1,
      exported_at: new Date().toISOString(),
      folders: fullDump.folders.filter((f) => f.deleted_at === null),
      tags: fullDump.tags.filter((t) => t.deleted_at === null),
      contacts: fullDump.contacts.filter((c) => c.deleted_at === null),
      history: fullDump.history.filter((h) => !h.deleted_at),
    };

    return reply
      .header('Content-Disposition', 'attachment; filename="cardium-backup.json"')
      .type('application/json; charset=utf-8')
      .send(JSON.stringify(payload, null, 2));
  });

  app.post('/api/import/json', async (req, reply) => {
    const rawBody = req.body as Record<string, unknown> | undefined;
    if (!rawBody) return reply.code(400).send({ error: 'JSON backup payload is required.' });

    let parsed: Partial<JsonBackupPayload>;
    if (typeof rawBody.content === 'string') {
      try {
        parsed = JSON.parse(rawBody.content) as Partial<JsonBackupPayload>;
      } catch {
        return reply.code(400).send({ error: 'Invalid JSON syntax in backup file.' });
      }
    } else {
      parsed = rawBody as Partial<JsonBackupPayload>;
    }

    if (!Array.isArray(parsed.contacts)) {
      return reply.code(400).send({ error: 'JSON backup must include a contacts array.' });
    }

    const applied = repo.applySyncBatch({
      folders: Array.isArray(parsed.folders) ? parsed.folders : [],
      tags: Array.isArray(parsed.tags) ? parsed.tags : [],
      contacts: parsed.contacts,
      history: Array.isArray(parsed.history) ? parsed.history : [],
    });

    const summary: ImportSummary = {
      imported: applied.applied.contacts,
      updated: 0,
      skipped: Math.max(0, parsed.contacts.length - applied.applied.contacts),
      tagsCreated: applied.applied.tags,
    };

    triggerBackgroundSync();
    return { summary };
  });

  app.get('/api/backup/sqlite', async (_req, reply) => {
    const buffer = repo.exportSqliteBackupBuffer();
    const dateStamp = new Date().toISOString().slice(0, 10);
    return reply
      .header('Content-Disposition', `attachment; filename="cardium-${dateStamp}.db"`)
      .type('application/vnd.sqlite3')
      .send(buffer);
  });

  // ---------- Sync Server & Client ----------

  app.get('/api/sync/ping', async (req, reply) => {
    if (!verifyBearerToken(req, reply, repo.getSettings().server_auth_token)) return;
    return {
      ok: true,
      app: 'cardium-address-book',
      version: APP_VERSION,
      server_time: new Date().toISOString(),
    };
  });

  app.get<{ Querystring: { since?: string; since_rev?: string } }>('/api/sync/pull', async (req, reply) => {
    if (!verifyBearerToken(req, reply, repo.getSettings().server_auth_token)) return;
    const sinceRev = parseRevParam(req.query.since_rev);
    return repo.getSyncPullPayload(req.query.since?.trim() || undefined, sinceRev ?? undefined);
  });

  // Live sync: remote Cardium instances long-poll this endpoint and get answered as soon as data changes
  app.get<{ Querystring: { since_rev?: string; timeout_ms?: string } }>('/api/sync/wait', async (req, reply) => {
    if (!verifyBearerToken(req, reply, repo.getSettings().server_auth_token)) return;
    return waitForChanges(reply, parseRevParam(req.query.since_rev) ?? -1, undefined, req.query.timeout_ms);
  });

  // Live UI updates: the web/desktop frontend long-polls this endpoint to refresh when data or sync state changes
  app.get<{ Querystring: { since_rev?: string; since_version?: string; timeout_ms?: string } }>(
    '/api/events/wait',
    async (req, reply) => {
      const sinceRev = parseRevParam(req.query.since_rev);
      const sinceVersion = parseRevParam(req.query.since_version);
      if (sinceRev === null || sinceVersion === null) return changeHub.snapshot(true);
      return waitForChanges(reply, sinceRev, sinceVersion, req.query.timeout_ms);
    },
  );

  app.post('/api/sync/push', async (req, reply) => {
    if (!verifyBearerToken(req, reply, repo.getSettings().server_auth_token)) return;
    const payload = (req.body ?? {}) as Partial<SyncPushRequest>;
    const result = repo.applySyncBatch({
      folders: Array.isArray(payload.folders) ? payload.folders : [],
      tags: Array.isArray(payload.tags) ? payload.tags : [],
      contacts: Array.isArray(payload.contacts) ? payload.contacts : [],
      history: Array.isArray(payload.history) ? payload.history : [],
    });
    // Forward received changes if this instance itself syncs with another upstream server
    if (Object.values(result.applied).some((n) => n > 0)) triggerBackgroundSync();
    return result;
  });

  app.post('/api/sync/test', async (req) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const settings = repo.getSettings();
    const str = (value: unknown, fallback: string) => (typeof value === 'string' ? value.trim() : fallback);
    const timeout = Number(body.timeout_minutes);

    return syncService.testConnection({
      serverUrl: str(body.server_url, settings.sync_server_url),
      token: str(body.token, settings.sync_token),
      proxyUrl: str(body.proxy_url, settings.sync_proxy_url) || undefined,
      timeoutMinutes: Number.isFinite(timeout) && timeout > 0 ? timeout : settings.sync_timeout_minutes,
    });
  });

  app.post('/api/sync/trigger', async (_req, reply) => {
    try {
      const result = await syncService.runSync();
      return { result, settings: repo.getSettings() };
    } catch (err) {
      return reply.code(400).send({ error: errorMessage(err), settings: repo.getSettings() });
    }
  });

  // ---------- Static Frontend Assets ----------

  if (options.staticDir && existsSync(options.staticDir)) {
    await app.register(fastifyStatic, {
      root: options.staticDir,
      prefix: '/',
      wildcard: true,
    });

    app.setNotFoundHandler(async (req, reply) => {
      if (
        req.url.startsWith('/api/') ||
        req.url.startsWith('/carddav') ||
        req.url.startsWith('/.well-known/') ||
        req.url.startsWith('/assets/')
      ) {
        return reply.code(404).send({ error: 'Endpoint not found.' });
      }
      if (existsSync(join(options.staticDir!, 'index.html'))) {
        return reply.sendFile('index.html');
      }
      return reply.code(404).send({ error: 'Frontend bundle not found.' });
    });
  }

  if (options.enableBackgroundSync) {
    syncService.startBackgroundLoop();
  }

  let closed = false;
  const close = async () => {
    if (closed) return;
    closed = true;
    syncService.stopBackgroundLoop();
    changeHub.close();
    await app.close();
    if (ownsDb) db.close();
  };

  return { app, db, repo, syncService, close };
}
