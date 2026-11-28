import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import fastifyCors from '@fastify/cors';
import fastifyStatic from '@fastify/static';
import {
  type ImportSummary,
  isContactSortField,
  isSortDirection,
  type JsonBackupPayload,
  normalizeContactInput,
  normalizeTagInput,
  sanitizeSettingsPatch,
  type SyncPushRequest,
  validateContactInput,
  validateTagInput,
} from '@cardium/shared';
import { registerCardDavRoutes } from './carddav.js';
import { type CsvFormat, parseContactsFromCsv, serializeContactsToCsv } from './csv.js';
import { type DatabaseSync, openDatabase } from './db.js';
import { CardiumRepository } from './repository.js';
import { SyncService } from './syncService.js';
import { parseVCards, serializeContactsToVCard, serializeContactToVCard } from './vcard.js';

export interface BuildServerOptions {
  dbPath?: string;
  db?: DatabaseSync;
  staticDir?: string;
  enableBackgroundSync?: boolean;
  logger?: boolean;
}

export interface CardiumServer {
  app: FastifyInstance;
  db: DatabaseSync;
  repo: CardiumRepository;
  syncService: SyncService;
  close: () => Promise<void>;
}

function verifyBearerToken(
  req: FastifyRequest,
  reply: FastifyReply,
  expectedToken: string,
): boolean {
  const auth = req.headers.authorization ?? '';
  if (!expectedToken || !auth.startsWith('Bearer ')) {
    reply.code(401).send({ error: 'Unauthorized: valid Bearer token required.' });
    return false;
  }
  const provided = auth.slice(7).trim();
  if (provided !== expectedToken) {
    reply.code(401).send({ error: 'Unauthorized: invalid sync token.' });
    return false;
  }
  return true;
}

export async function buildCardiumServer(options: BuildServerOptions = {}): Promise<CardiumServer> {
  const db = options.db ?? openDatabase(options.dbPath ?? ':memory:');
  const ownsDb = !options.db;
  const repo = new CardiumRepository(db);
  const syncService = new SyncService(repo);

  const app = Fastify({
    logger: options.logger ?? false,
    bodyLimit: 25 * 1024 * 1024, // 25 MB for large vCard/JSON imports
  });

  await app.register(fastifyCors, {
    origin: true,
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS', 'PROPFIND', 'REPORT'],
  });

  // CardDAV protocol endpoints (/.well-known/carddav and /carddav/*)
  registerCardDavRoutes(app, repo);

  // Healthcheck
  app.get('/api/health', async () => ({
    status: 'ok',
    app: 'cardium-address-book',
    version: '0.1.0',
    timestamp: new Date().toISOString(),
  }));

  // ---------- Contacts ----------

  app.get<{
    Querystring: { search?: string; tagUuid?: string; sortBy?: string; sortDir?: string };
  }>('/api/contacts', async (req) => {
    const contacts = repo.listContacts({
      search: req.query.search,
      tagUuid: req.query.tagUuid,
      sortBy: isContactSortField(req.query.sortBy) ? req.query.sortBy : 'last_name',
      sortDir: isSortDirection(req.query.sortDir) ? req.query.sortDir : 'asc',
    });
    return { contacts };
  });

  app.get<{ Params: { uuid: string } }>('/api/contacts/:uuid', async (req, reply) => {
    const contact = repo.getContact(req.params.uuid);
    if (!contact) {
      return reply.code(404).send({ error: 'Contact not found.' });
    }
    const history = repo.getContactHistory(req.params.uuid);
    return { contact, history };
  });

  app.get<{ Params: { uuid: string } }>('/api/contacts/:uuid/history', async (req, reply) => {
    const contact = repo.getContact(req.params.uuid);
    if (!contact) {
      return reply.code(404).send({ error: 'Contact not found.' });
    }
    return { history: repo.getContactHistory(req.params.uuid) };
  });

  app.get<{ Params: { uuid: string }; Querystring: { version?: string } }>(
    '/api/contacts/:uuid/export/vcard',
    async (req, reply) => {
      const contact = repo.getContact(req.params.uuid);
      if (!contact) {
        return reply.code(404).send({ error: 'Contact not found.' });
      }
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
    const body = (req.body ?? {}) as Record<string, unknown>;
    const normalized = normalizeContactInput(body);
    const validation = validateContactInput(normalized);
    if (!validation.valid) {
      return reply.code(400).send({ error: validation.error });
    }

    const contact = repo.createContact(normalized);
    void syncService.syncIfConfigured();
    return reply.code(201).send({ contact, history: [] });
  });

  app.put<{ Params: { uuid: string } }>('/api/contacts/:uuid', async (req, reply) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const normalized = normalizeContactInput(body);
    const validation = validateContactInput(normalized);
    if (!validation.valid) {
      return reply.code(400).send({ error: validation.error });
    }

    const updated = repo.updateContact(req.params.uuid, normalized);
    if (!updated) {
      return reply.code(404).send({ error: 'Contact not found.' });
    }

    const history = repo.getContactHistory(req.params.uuid);
    void syncService.syncIfConfigured();
    return { contact: updated, history };
  });

  app.delete<{ Params: { uuid: string } }>('/api/contacts/:uuid', async (req, reply) => {
    const deleted = repo.deleteContact(req.params.uuid);
    if (!deleted) {
      return reply.code(404).send({ error: 'Contact not found.' });
    }
    void syncService.syncIfConfigured();
    return reply.code(204).send();
  });

  // ---------- Tags ----------

  app.get('/api/tags', async () => {
    return { tags: repo.listTags() };
  });

  app.post('/api/tags', async (req, reply) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const normalized = normalizeTagInput(body);
    const validation = validateTagInput(normalized);
    if (!validation.valid) {
      return reply.code(400).send({ error: validation.error });
    }

    const tag = repo.createTag(normalized);
    void syncService.syncIfConfigured();
    return reply.code(201).send({ tag });
  });

  app.put<{ Params: { uuid: string } }>('/api/tags/:uuid', async (req, reply) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const normalized = normalizeTagInput(body);
    const validation = validateTagInput(normalized);
    if (!validation.valid) {
      return reply.code(400).send({ error: validation.error });
    }

    const updated = repo.updateTag(req.params.uuid, normalized);
    if (!updated) {
      return reply.code(404).send({ error: 'Tag not found.' });
    }
    void syncService.syncIfConfigured();
    return { tag: updated };
  });

  app.delete<{ Params: { uuid: string } }>('/api/tags/:uuid', async (req, reply) => {
    const deleted = repo.deleteTag(req.params.uuid);
    if (!deleted) {
      return reply.code(404).send({ error: 'Tag not found.' });
    }
    void syncService.syncIfConfigured();
    return reply.code(204).send();
  });

  // ---------- Settings ----------

  app.get('/api/settings', async () => {
    return { settings: repo.getSettings() };
  });

  app.put('/api/settings', async (req) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const patch = sanitizeSettingsPatch(body);
    const settings = repo.updateSettings(patch);
    return { settings };
  });

  app.post('/api/settings/regenerate-server-token', async () => {
    const newToken = randomBytes(24).toString('hex');
    const settings = repo.updateSettings({ server_auth_token: newToken });
    return { settings };
  });

  // ---------- Import / Export & Backup ----------

  app.get<{ Querystring: { version?: string } }>('/api/export/vcard', async (req, reply) => {
    const version = req.query.version === '4.0' ? '4.0' : '3.0';
    const contacts = repo.listContacts();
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

    const parsedList = parseVCards(body.content);
    const summary: ImportSummary = { imported: 0, updated: 0, skipped: 0, tagsCreated: 0 };

    for (const item of parsedList) {
      const tagUuids: string[] = [];
      for (const tagName of item.tagNames) {
        const { tag, created } = repo.findOrCreateTagByName(tagName);
        if (created) summary.tagsCreated++;
        tagUuids.push(tag.uuid);
      }

      const normalized = normalizeContactInput({ ...item.input, tag_uuids: tagUuids });
      const check = validateContactInput(normalized);
      if (!check.valid) {
        summary.skipped++;
        continue;
      }

      const res = repo.upsertContactFromImport(item.uuid, normalized);
      if (res.action === 'imported') summary.imported++;
      else summary.updated++;
    }

    void syncService.syncIfConfigured();
    return { summary };
  });

  app.get<{ Querystring: { format?: string } }>('/api/export/csv', async (req, reply) => {
    const format: CsvFormat = req.query.format === 'google' ? 'google' : 'cardium';
    const contacts = repo.listContacts();
    const content = serializeContactsToCsv(contacts, format);
    const filename =
      format === 'google' ? 'cardium-google-contacts.csv' : 'cardium-contacts.csv';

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

    const parsedList = parseContactsFromCsv(body.content);
    const summary: ImportSummary = { imported: 0, updated: 0, skipped: 0, tagsCreated: 0 };

    for (const item of parsedList) {
      const tagUuids: string[] = [];
      for (const tagName of item.tagNames) {
        const { tag, created } = repo.findOrCreateTagByName(tagName);
        if (created) summary.tagsCreated++;
        tagUuids.push(tag.uuid);
      }

      const normalized = normalizeContactInput({ ...item.input, tag_uuids: tagUuids });
      const check = validateContactInput(normalized);
      if (!check.valid) {
        summary.skipped++;
        continue;
      }

      const res = repo.upsertContactFromImport(item.uuid, normalized);
      if (res.action === 'imported') summary.imported++;
      else summary.updated++;
    }

    void syncService.syncIfConfigured();
    return { summary };
  });

  app.get('/api/export/json', async (_req, reply) => {
    const fullDump = repo.getSyncPullPayload();
    const payload: JsonBackupPayload = {
      format: 'cardium-backup',
      version: 1,
      exported_at: new Date().toISOString(),
      tags: fullDump.tags.filter((t) => t.deleted_at === null),
      contacts: fullDump.contacts.filter((c) => c.deleted_at === null),
      history: fullDump.history,
    };

    return reply
      .header('Content-Disposition', 'attachment; filename="cardium-backup.json"')
      .type('application/json; charset=utf-8')
      .send(JSON.stringify(payload, null, 2));
  });

  app.post('/api/import/json', async (req, reply) => {
    const rawBody = req.body as Record<string, unknown> | undefined;
    if (!rawBody) {
      return reply.code(400).send({ error: 'JSON backup payload is required.' });
    }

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

    void syncService.syncIfConfigured();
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

  // ---------- Sync Server & Client Trigger ----------

  app.get<{ Querystring: { since?: string } }>('/api/sync/pull', async (req, reply) => {
    const expectedToken = repo.getSettings().server_auth_token;
    if (!verifyBearerToken(req, reply, expectedToken)) return;

    const since = req.query.since?.trim() || undefined;
    return repo.getSyncPullPayload(since);
  });

  app.post('/api/sync/push', async (req, reply) => {
    const expectedToken = repo.getSettings().server_auth_token;
    if (!verifyBearerToken(req, reply, expectedToken)) return;

    const payload = (req.body ?? {}) as Partial<SyncPushRequest>;
    return repo.applySyncBatch({
      tags: Array.isArray(payload.tags) ? payload.tags : [],
      contacts: Array.isArray(payload.contacts) ? payload.contacts : [],
      history: Array.isArray(payload.history) ? payload.history : [],
    });
  });

  app.post('/api/sync/trigger', async (_req, reply) => {
    try {
      const result = await syncService.runSync();
      return { result, settings: repo.getSettings() };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return reply.code(400).send({ error: message, settings: repo.getSettings() });
    }
  });

  // ---------- Static Frontend Assets ----------

  if (options.staticDir && existsSync(options.staticDir)) {
    await app.register(fastifyStatic, {
      root: options.staticDir,
      prefix: '/',
      wildcard: false,
    });

    app.setNotFoundHandler(async (req, reply) => {
      if (
        req.url.startsWith('/api/') ||
        req.url.startsWith('/carddav') ||
        req.url.startsWith('/.well-known/')
      ) {
        return reply.code(404).send({ error: 'Endpoint not found.' });
      }
      const indexFile = join(options.staticDir!, 'index.html');
      if (existsSync(indexFile)) {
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
    await app.close();
    if (ownsDb) {
      db.close();
    }
  };

  return { app, db, repo, syncService, close };
}
