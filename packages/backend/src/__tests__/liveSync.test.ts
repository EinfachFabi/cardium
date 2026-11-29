import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import Fastify from 'fastify';
import type { ChangeWaitResponse, Contact } from '@cardium/shared';
import { buildCardiumServer } from '../app.js';

async function waitFor(check: () => boolean, timeoutMs = 5_000, label = 'condition'): Promise<void> {
  const started = Date.now();
  while (!check()) {
    if (Date.now() - started > timeoutMs) throw new Error(`Timed out waiting for ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

describe('Live bidirectional sync (v0.2.0)', () => {
  it('pushes local changes even if the local clock is far behind the server clock', async () => {
    const hub = await buildCardiumServer({ dbPath: ':memory:' });
    const client = await buildCardiumServer({ dbPath: ':memory:' });
    try {
      const hubAddress = await hub.app.listen({ port: 0, host: '127.0.0.1' });
      client.repo.updateSettings({ sync_server_url: hubAddress, sync_timeout_minutes: 0.5 });

      await client.syncService.runSync();

      // Simulate a client (e.g. Windows PC) whose clock is behind the Docker host
      const contact = client.repo.createContact({ first_name: 'Ada', last_name: 'Lovelace', tag_uuids: [] });
      client.db
        .prepare(`UPDATE contacts SET updated_at = ?, created_at = ? WHERE uuid = ?`)
        .run('2001-01-01T00:00:00.000Z', '2001-01-01T00:00:00.000Z', contact.uuid);

      const result = await client.syncService.runSync();
      assert.equal(result.pushed.contacts, 1);
      assert.equal(hub.repo.getContact(contact.uuid)?.last_name, 'Lovelace');

      // Also verify editing & deleting a record pulled from a server whose clock is far ahead (monotonic updated_at)
      const hubFolder = hub.repo.createFolder('Future Folder');
      const hubContact = hub.repo.createContact({
        first_name: 'Katherine',
        last_name: 'Johnson',
        folder_uuid: hubFolder.uuid,
        tag_uuids: [],
      });
      const futureTs = '2099-01-01T00:00:00.000Z';
      hub.db.prepare(`UPDATE folders SET updated_at = ? WHERE uuid = ?`).run(futureTs, hubFolder.uuid);
      hub.db.prepare(`UPDATE contacts SET updated_at = ? WHERE uuid = ?`).run(futureTs, hubContact.uuid);

      await client.syncService.runSync();
      assert.equal(client.repo.getContact(hubContact.uuid)?.last_name, 'Johnson');
      assert.equal(client.repo.getFolder(hubFolder.uuid)?.name, 'Future Folder');

      // Client edits the future-stamped contact and deletes the future-stamped folder
      client.repo.updateContact(hubContact.uuid, {
        first_name: 'Katherine',
        last_name: 'Johnson',
        city: 'Hampton',
        folder_uuid: hubFolder.uuid,
        tag_uuids: [],
      });
      client.repo.deleteFolder(hubFolder.uuid);

      const updatePush = await client.syncService.runSync();
      assert.equal(updatePush.pushed.contacts, 1);
      assert.equal(updatePush.pushed.folders, 1);
      assert.equal(hub.repo.getContact(hubContact.uuid)?.city, 'Hampton');
      assert.equal(hub.repo.getFolder(hubFolder.uuid), null);

      // Client deletes the future-stamped contact
      client.repo.deleteContact(hubContact.uuid);
      const deletePush = await client.syncService.runSync();
      assert.equal(deletePush.pushed.contacts, 1);
      assert.equal(hub.repo.getContact(hubContact.uuid), null);

      // A follow-up sync is a no-op in both directions (no echo of pulled/pushed records)
      const idle = await client.syncService.runSync();
      assert.equal(idle.pushed.contacts, 0);
      assert.equal(idle.pulled.contacts, 0);
    } finally {
      await client.close();
      await hub.close();
    }
  });

  it('syncs on startup and live in both directions', async () => {
    const hub = await buildCardiumServer({ dbPath: ':memory:' });
    const hubAddress = await hub.app.listen({ port: 0, host: '127.0.0.1' });
    const existing = hub.repo.createContact({ first_name: 'Grace', last_name: 'Hopper', tag_uuids: [] });

    const client = await buildCardiumServer({ dbPath: ':memory:', enableBackgroundSync: true });
    try {
      // Configure sync via API (like the Settings dialog) → triggers an immediate sync
      const settingsRes = await client.app.inject({
        method: 'PUT',
        url: '/api/settings',
        payload: { sync_server_url: hubAddress, sync_timeout_minutes: 0.5 },
      });
      assert.equal(settingsRes.statusCode, 200);
      await waitFor(() => client.repo.getContact(existing.uuid) !== null, 5_000, 'initial pull');

      // Remote → local (live, via long-poll)
      const hubCreate = await hub.app.inject({
        method: 'POST',
        url: '/api/contacts',
        payload: { first_name: 'Linus', last_name: 'Torvalds' },
      });
      const fromHub = (hubCreate.json() as { contact: Contact }).contact;
      await waitFor(() => client.repo.getContact(fromHub.uuid) !== null, 5_000, 'live pull');

      // Local → remote (live push after a local change)
      const clientCreate = await client.app.inject({
        method: 'POST',
        url: '/api/contacts',
        payload: { first_name: 'Margaret', last_name: 'Hamilton' },
      });
      const fromClient = (clientCreate.json() as { contact: Contact }).contact;
      await waitFor(() => hub.repo.getContact(fromClient.uuid) !== null, 5_000, 'live push');

      // Edits and deletions propagate as well
      await hub.app.inject({
        method: 'PUT',
        url: `/api/contacts/${fromClient.uuid}`,
        payload: { first_name: 'Margaret', last_name: 'Hamilton', city: 'Boston' },
      });
      await waitFor(() => client.repo.getContact(fromClient.uuid)?.city === 'Boston', 5_000, 'live edit');

      await client.app.inject({ method: 'DELETE', url: `/api/contacts/${fromHub.uuid}` });
      await waitFor(() => hub.repo.getContact(fromHub.uuid) === null, 5_000, 'live delete');

      assert.equal(client.repo.getSettings().last_sync_status, 'success');
    } finally {
      await client.close();
      await hub.close();
    }
  });

  it('wakes up UI long-polls on data changes', async () => {
    const server = await buildCardiumServer({ dbPath: ':memory:' });
    try {
      const initial = (await server.app.inject({ method: 'GET', url: '/api/events/wait' })).json() as ChangeWaitResponse;
      assert.equal(typeof initial.rev, 'number');

      const pending = server.app.inject({
        method: 'GET',
        url: `/api/events/wait?since_rev=${initial.rev}&since_version=${initial.version}&timeout_ms=5000`,
      });
      await new Promise((resolve) => setTimeout(resolve, 50));
      await server.app.inject({ method: 'POST', url: '/api/contacts', payload: { first_name: 'Alan', last_name: 'Turing' } });

      const woke = (await pending).json() as ChangeWaitResponse;
      assert.equal(woke.changed, true);
      assert.ok(woke.rev > initial.rev);

      const timedOut = (
        await server.app.inject({
          method: 'GET',
          url: `/api/events/wait?since_rev=${woke.rev}&since_version=${woke.version}&timeout_ms=50`,
        })
      ).json() as ChangeWaitResponse;
      assert.equal(timedOut.changed, false);
    } finally {
      await server.close();
    }
  });

  it('aborts an in-flight hung sync when sync settings change and syncs with the new server immediately', async () => {
    // Slow server that never responds to /api/sync/pull until aborted
    const slowServer = Fastify({ logger: false });
    let pullStarted = false;
    const pendingTimers: ReturnType<typeof setTimeout>[] = [];
    slowServer.get('/api/sync/pull', async (_req, reply) => {
      pullStarted = true;
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 60_000);
        timer.unref?.();
        pendingTimers.push(timer);
        reply.raw.once('close', () => {
          clearTimeout(timer);
          resolve();
        });
      });
      return { server_time: new Date().toISOString(), folders: [], tags: [], contacts: [], history: [] };
    });

    const goodHub = await buildCardiumServer({ dbPath: ':memory:' });
    const client = await buildCardiumServer({ dbPath: ':memory:', enableBackgroundSync: true });
    try {
      const slowAddress = await slowServer.listen({ port: 0, host: '127.0.0.1' });
      const goodAddress = await goodHub.app.listen({ port: 0, host: '127.0.0.1' });

      const hubContact = goodHub.repo.createContact({ first_name: 'Hedy', last_name: 'Lamarr', tag_uuids: [] });

      // Point client at the hanging server first
      await client.app.inject({
        method: 'PUT',
        url: '/api/settings',
        payload: { sync_server_url: slowAddress, sync_timeout_minutes: 2 },
      });
      await waitFor(() => pullStarted, 3_000, 'hung pull to start');

      // Now fix the URL via settings: the hung request must abort immediately and sync with goodHub
      const startedSwitch = Date.now();
      await client.app.inject({
        method: 'PUT',
        url: '/api/settings',
        payload: { sync_server_url: goodAddress, sync_timeout_minutes: 2 },
      });

      await waitFor(() => client.repo.getContact(hubContact.uuid) !== null, 3_000, 'sync after URL switch');
      assert.ok(Date.now() - startedSwitch < 3_000);
      assert.equal(client.repo.getSettings().last_sync_status, 'success');
    } finally {
      for (const t of pendingTimers) clearTimeout(t);
      await client.close();
      await goodHub.close();
      await slowServer.close();
    }
  });
});
