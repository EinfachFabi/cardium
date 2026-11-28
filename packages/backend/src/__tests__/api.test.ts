import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import Fastify from 'fastify';
import {
  APP_VERSION,
  type Contact,
  type ContactAuditEntry,
  DEFAULT_TAG_UUIDS,
  type Folder,
  type SyncTestResult,
  type Tag,
  type UpdateCheckResult,
} from '@cardium/shared';
import { buildCardiumServer } from '../app.js';

describe('Cardium Backend API, Audit Log, Folders, Import/Export, Sync & CardDAV', () => {
  it('seeds default English tags, Trilium dark theme and sync defaults', async () => {
    const server = await buildCardiumServer({ dbPath: ':memory:' });
    try {
      const tagsRes = await server.app.inject({ method: 'GET', url: '/api/tags' });
      assert.equal(tagsRes.statusCode, 200);
      const { tags } = tagsRes.json() as { tags: Tag[] };
      assert.deepEqual(tags.map((t) => t.name).sort(), ['Private', 'Work']);

      const settingsRes = await server.app.inject({ method: 'GET', url: '/api/settings' });
      const { settings } = settingsRes.json();
      assert.equal(settings.language, 'en');
      assert.equal(settings.theme, 'standard-dark');
      assert.equal(settings.zoom_factor, 1);
      assert.equal(settings.sync_timeout_minutes, 2);

      const patched = await server.app.inject({
        method: 'PUT',
        url: '/api/settings',
        payload: {
          theme: 'monokai',
          zoom_factor: 1.5,
          sync_server_url: '192.168.2.10:4180',
          sync_proxy_url: 'http://proxy:8080',
          sync_timeout_minutes: 5,
        },
      });
      const next = patched.json().settings;
      assert.equal(next.theme, 'monokai');
      assert.equal(next.zoom_factor, 1.5);
      assert.equal(next.sync_server_url, 'http://192.168.2.10:4180');
      assert.equal(next.sync_proxy_url, 'http://proxy:8080');
      assert.equal(next.sync_timeout_minutes, 5);
    } finally {
      await server.close();
    }
  });

  it('creates, searches, updates contacts and records field-level audit history', async () => {
    const server = await buildCardiumServer({ dbPath: ':memory:' });
    try {
      const createRes = await server.app.inject({
        method: 'POST',
        url: '/api/contacts',
        payload: {
          first_name: 'Ada',
          last_name: 'Lovelace',
          middle_name: 'Augusta',
          birthday: '1815-12-10',
          phone_mobile: '+44 7700 900077',
          street: 'St James Square',
          house_number: '12',
          postal_code: 'SW1Y 4LB',
          city: 'London',
          notes: 'Analytical Engine pioneer',
          tag_uuids: [DEFAULT_TAG_UUIDS.WORK],
        },
      });
      assert.equal(createRes.statusCode, 201);
      const { contact } = createRes.json() as { contact: Contact };
      assert.equal(contact.tags[0].name, 'Work');
      assert.equal(contact.folder_uuid, null);

      const updateRes = await server.app.inject({
        method: 'PUT',
        url: `/api/contacts/${contact.uuid}`,
        payload: {
          first_name: 'Ada',
          last_name: 'Lovelace',
          middle_name: 'Augusta',
          birthday: '1815-12-10',
          phone_mobile: '+44 7700 999999',
          street: 'Dorset Street',
          house_number: '12',
          postal_code: 'SW1Y 4LB',
          city: 'London',
          notes: 'Analytical Engine pioneer',
          tag_uuids: [DEFAULT_TAG_UUIDS.PRIVATE, DEFAULT_TAG_UUIDS.WORK],
        },
      });
      assert.equal(updateRes.statusCode, 200);
      const { history } = updateRes.json() as { history: ContactAuditEntry[] };
      assert.equal(history.length, 3);
      assert.equal(history.find((h) => h.field_name === 'phone_mobile')?.old_value, '+44 7700 900077');
      assert.equal(history.find((h) => h.field_name === 'street')?.new_value, 'Dorset Street');
      assert.equal(history.find((h) => h.field_name === 'tags')?.new_value, 'Private, Work');

      const searchRes = await server.app.inject({ method: 'GET', url: '/api/contacts?search=999999' });
      assert.equal((searchRes.json() as { contacts: Contact[] }).contacts.length, 1);

      const delRes = await server.app.inject({ method: 'DELETE', url: `/api/contacts/${contact.uuid}` });
      assert.equal(delRes.statusCode, 204);
      const listAfterDelete = await server.app.inject({ method: 'GET', url: '/api/contacts' });
      assert.equal((listAfterDelete.json() as { contacts: Contact[] }).contacts.length, 0);
    } finally {
      await server.close();
    }
  });

  it('does not log history when a previously empty field is filled for the first time', async () => {
    const server = await buildCardiumServer({ dbPath: ':memory:' });
    try {
      const base = { first_name: 'Alan', last_name: 'Turing' };
      const created = server.repo.createContact(base);

      const filled = server.repo.updateContact(created.uuid, {
        ...base,
        phone_mobile: '+44 1625 000000',
        city: 'Wilmslow',
        tag_uuids: [DEFAULT_TAG_UUIDS.WORK],
      });
      assert.equal(filled?.phone_mobile, '+44 1625 000000');
      assert.equal(filled?.city, 'Wilmslow');
      assert.equal(server.repo.getContactHistory(created.uuid).length, 0);

      server.repo.updateContact(created.uuid, {
        ...base,
        phone_mobile: '+44 1625 999999',
        city: 'Wilmslow',
        tag_uuids: [DEFAULT_TAG_UUIDS.WORK],
      });
      const history = server.repo.getContactHistory(created.uuid);
      assert.equal(history.length, 1);
      assert.equal(history[0].field_name, 'phone_mobile');
      assert.equal(history[0].old_value, '+44 1625 000000');
    } finally {
      await server.close();
    }
  });

  it('manages nested folders, filters contacts by folder subtree and reparents on delete', async () => {
    const server = await buildCardiumServer({ dbPath: ':memory:' });
    try {
      const createFolder = async (name: string, parent_uuid?: string) => {
        const res = await server.app.inject({ method: 'POST', url: '/api/folders', payload: { name, parent_uuid } });
        assert.equal(res.statusCode, 201);
        return (res.json() as { folder: Folder }).folder;
      };

      const family = await createFolder('Family');
      const cousins = await createFolder('Cousins', family.uuid);
      const work = await createFolder('Work');
      assert.equal(cousins.parent_uuid, family.uuid);

      const a = server.repo.createContact({ first_name: 'Anna', last_name: 'A', folder_uuid: family.uuid });
      const b = server.repo.createContact({ first_name: 'Ben', last_name: 'B', folder_uuid: cousins.uuid });
      const c = server.repo.createContact({ first_name: 'Carl', last_name: 'C' });
      assert.equal(a.folder_uuid, family.uuid);

      const countIn = async (folderUuid: string) => {
        const res = await server.app.inject({ method: 'GET', url: `/api/contacts?folderUuid=${folderUuid}` });
        return (res.json() as { contacts: Contact[] }).contacts.length;
      };

      assert.equal(await countIn(family.uuid), 2);
      assert.equal(await countIn(cousins.uuid), 1);

      // 3rd-level subfolder creation is rejected (max 2 levels deep)
      const thirdLevelRes = await server.app.inject({
        method: 'POST',
        url: '/api/folders',
        payload: { name: 'Second Cousins', parent_uuid: cousins.uuid },
      });
      assert.equal(thirdLevelRes.statusCode, 400);

      // Moving a folder that already has subfolders into another folder is rejected
      const tooDeepMoveRes = await server.app.inject({
        method: 'PUT',
        url: `/api/folders/${family.uuid}`,
        payload: { parent_uuid: work.uuid },
      });
      assert.equal(tooDeepMoveRes.statusCode, 400);

      // Cycles are rejected
      const cycleRes = await server.app.inject({
        method: 'PUT',
        url: `/api/folders/${family.uuid}`,
        payload: { parent_uuid: cousins.uuid },
      });
      assert.equal(cycleRes.statusCode, 400);

      // Move "Cousins" below "Work" and contact C into "Work"
      const moveRes = await server.app.inject({
        method: 'PUT',
        url: `/api/folders/${cousins.uuid}`,
        payload: { parent_uuid: work.uuid },
      });
      assert.equal(moveRes.statusCode, 200);
      assert.equal(await countIn(family.uuid), 1);

      const moveContactRes = await server.app.inject({
        method: 'PUT',
        url: `/api/contacts/${c.uuid}/folder`,
        payload: { folder_uuid: work.uuid },
      });
      assert.equal(moveContactRes.statusCode, 200);
      assert.equal(await countIn(work.uuid), 2);
      assert.equal(server.repo.getContactHistory(c.uuid).length, 0);

      // Deleting "Work" moves its subfolders & contacts to the root
      const delRes = await server.app.inject({ method: 'DELETE', url: `/api/folders/${work.uuid}` });
      assert.equal(delRes.statusCode, 204);
      assert.equal(server.repo.getFolder(cousins.uuid)?.parent_uuid, null);
      assert.equal(server.repo.getContact(c.uuid)?.folder_uuid, null);
      assert.equal(server.repo.getContact(b.uuid)?.folder_uuid, cousins.uuid);

      const listRes = await server.app.inject({ method: 'GET', url: '/api/folders' });
      assert.equal((listRes.json() as { folders: Folder[] }).folders.length, 2);
    } finally {
      await server.close();
    }
  });

  it('round-trips vCard, Google CSV and JSON backups (incl. folders & history)', async () => {
    const serverA = await buildCardiumServer({ dbPath: ':memory:' });
    const serverB = await buildCardiumServer({ dbPath: ':memory:' });
    const serverC = await buildCardiumServer({ dbPath: ':memory:' });
    const serverD = await buildCardiumServer({ dbPath: ':memory:' });

    try {
      const folder = serverA.repo.createFolder('Computing Pioneers');
      const created = await serverA.app.inject({
        method: 'POST',
        url: '/api/contacts',
        payload: {
          first_name: 'Grace',
          last_name: 'Hopper',
          birthday: '1906-12-09',
          phone_home: '+1-202-555-0101',
          phone_mobile: '+1-202-555-0199',
          street: 'Arlington Blvd',
          house_number: '42',
          postal_code: '22201',
          city: 'Arlington',
          notes: 'COBOL compiler inventor',
          tag_uuids: [DEFAULT_TAG_UUIDS.WORK],
          folder_uuid: folder.uuid,
        },
      });
      const grace = (created.json() as { contact: Contact }).contact;
      assert.equal(grace.folder_uuid, folder.uuid);

      await serverA.app.inject({
        method: 'PUT',
        url: `/api/contacts/${grace.uuid}`,
        payload: { ...grace, notes: 'COBOL & linker pioneer', tag_uuids: [DEFAULT_TAG_UUIDS.WORK] },
      });

      const vcfExport = await serverA.app.inject({ method: 'GET', url: '/api/export/vcard?version=3.0' });
      assert.match(vcfExport.body, /BEGIN:VCARD/);
      await serverB.app.inject({ method: 'POST', url: '/api/import/vcard', payload: { content: vcfExport.body } });
      const bContacts = serverB.repo.listContacts();
      assert.equal(bContacts.length, 1);
      assert.equal(bContacts[0].street, 'Arlington Blvd');
      assert.equal(bContacts[0].house_number, '42');

      const googleCsvExport = await serverA.app.inject({ method: 'GET', url: '/api/export/csv?format=google' });
      await serverC.app.inject({ method: 'POST', url: '/api/import/csv', payload: { content: googleCsvExport.body } });
      const cContacts = serverC.repo.listContacts();
      assert.equal(cContacts.length, 1);
      assert.equal(cContacts[0].city, 'Arlington');

      const jsonExport = await serverA.app.inject({ method: 'GET', url: '/api/export/json' });
      const jsonImport = await serverD.app.inject({
        method: 'POST',
        url: '/api/import/json',
        payload: { content: jsonExport.body },
      });
      assert.equal(jsonImport.statusCode, 200);
      const dContact = serverD.repo.getContact(grace.uuid);
      assert.equal(dContact?.notes, 'COBOL & linker pioneer');
      assert.equal(dContact?.folder_uuid, folder.uuid);
      assert.equal(serverD.repo.getFolder(folder.uuid)?.name, 'Computing Pioneers');
      assert.equal(serverD.repo.getContactHistory(grace.uuid).length, 1);
    } finally {
      await serverA.close();
      await serverB.close();
      await serverC.close();
      await serverD.close();
    }
  });

  it('tests the connection and synchronizes bidirectionally with a remote Cardium server', async () => {
    const hub = await buildCardiumServer({ dbPath: ':memory:' });
    const client = await buildCardiumServer({ dbPath: ':memory:' });

    try {
      const hubAddress = await hub.app.listen({ port: 0, host: '127.0.0.1' });
      const hostAndPort = hubAddress.replace(/^http:\/\//, '');

      // Default open sync (no token required, host:port without http:// works directly)
      const goodTest = await client.app.inject({
        method: 'POST',
        url: '/api/sync/test',
        payload: { server_url: hostAndPort, timeout_minutes: 0.5 },
      });
      const goodResult = goodTest.json() as SyncTestResult;
      assert.equal(goodResult.ok, true);
      assert.equal(goodResult.remote_version, APP_VERSION);

      const hubContact = hub.repo.createContact({
        first_name: 'Linus',
        last_name: 'Torvalds',
        city: 'Portland',
        tag_uuids: [DEFAULT_TAG_UUIDS.WORK],
      });

      const friends = client.repo.createFolder('Friends');
      const clientContact = client.repo.createContact({
        first_name: 'Margaret',
        last_name: 'Hamilton',
        city: 'Cambridge',
        notes: 'Flight software',
        tag_uuids: [DEFAULT_TAG_UUIDS.PRIVATE],
        folder_uuid: friends.uuid,
      });
      client.repo.updateContact(clientContact.uuid, {
        ...clientContact,
        notes: 'Apollo Flight Software Director',
        tag_uuids: [DEFAULT_TAG_UUIDS.PRIVATE],
      });

      client.repo.updateSettings({
        sync_server_url: hostAndPort,
        sync_timeout_minutes: 0.5,
      });

      const triggerRes = await client.app.inject({ method: 'POST', url: '/api/sync/trigger' });
      assert.equal(triggerRes.statusCode, 200);

      assert.ok(client.repo.getContact(hubContact.uuid));
      assert.ok(hub.repo.getContact(clientContact.uuid));
      assert.equal(hub.repo.getFolder(friends.uuid)?.name, 'Friends');
      assert.equal(hub.repo.getContact(clientContact.uuid)?.folder_uuid, friends.uuid);
      assert.equal(hub.repo.getContactHistory(clientContact.uuid).length, 1);

      // CardDAV PROPFIND works cleanly
      const propfindRes = await hub.app.inject({
        method: 'PROPFIND',
        url: '/carddav/addressbook/',
        headers: { Depth: '1' },
      });
      assert.equal(propfindRes.statusCode, 207);
      assert.match(propfindRes.body, new RegExp(hubContact.uuid));
      assert.match(propfindRes.body, new RegExp(clientContact.uuid));
    } finally {
      await client.close();
      await hub.close();
    }
  });

  it('reports system info and detects new GitHub releases', async () => {
    const fakeGitHub = Fastify();
    fakeGitHub.get('/repos/:owner/:repo/releases/latest', async () => ({
      tag_name: 'v9.9.9',
      name: 'Cardium 9.9.9',
      html_url: 'https://github.com/example/cardium/releases/tag/v9.9.9',
      body: 'New features',
      published_at: '2026-12-01T00:00:00Z',
      assets: [
        {
          name: 'Cardium-Address-Book-Setup-9.9.9.exe',
          browser_download_url: 'https://example.com/setup.exe',
          size: 1234,
        },
      ],
    }));
    const apiBase = await fakeGitHub.listen({ port: 0, host: '127.0.0.1' });

    const server = await buildCardiumServer({
      dbPath: ':memory:',
      runtime: 'docker',
      updateRepo: 'example/cardium',
      updateApiBase: apiBase,
    });

    try {
      server.repo.createContact({ first_name: 'Test', last_name: 'User' });
      const infoRes = await server.app.inject({ method: 'GET', url: '/api/system/info' });
      const info = infoRes.json();
      assert.equal(info.version, APP_VERSION);
      assert.equal(info.runtime, 'docker');
      assert.equal(info.contacts_count, 1);
      assert.equal(info.tags_count, 2);

      const updateRes = await server.app.inject({ method: 'GET', url: '/api/system/update-check' });
      const update = updateRes.json() as UpdateCheckResult;
      assert.equal(update.error, null);
      assert.equal(update.latest_version, '9.9.9');
      assert.equal(update.has_update, true);
      assert.equal(update.assets.length, 1);
    } finally {
      await server.close();
      await fakeGitHub.close();
    }
  });
});
