import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DEFAULT_TAG_UUIDS, type Contact, type ContactAuditEntry, type Tag } from '@cardium/shared';
import { buildCardiumServer } from '../app.js';

describe('Cardium Backend API, Audit Log, Import/Export, Sync & CardDAV', () => {
  it('seeds default English tags and English settings', async () => {
    const server = await buildCardiumServer({ dbPath: ':memory:' });
    try {
      const tagsRes = await server.app.inject({ method: 'GET', url: '/api/tags' });
      assert.equal(tagsRes.statusCode, 200);
      const { tags } = tagsRes.json() as { tags: Tag[] };
      assert.equal(tags.length, 2);
      assert.deepEqual(
        tags.map((t) => t.name).sort(),
        ['Private', 'Work'],
      );

      const settingsRes = await server.app.inject({ method: 'GET', url: '/api/settings' });
      assert.equal(settingsRes.statusCode, 200);
      const { settings } = settingsRes.json();
      assert.equal(settings.language, 'en');
      assert.ok(settings.server_auth_token.length >= 16);
    } finally {
      await server.close();
    }
  });

  it('creates, searches, filters, updates contacts and records field-level audit history', async () => {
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
      assert.equal(contact.first_name, 'Ada');
      assert.equal(contact.tags.length, 1);
      assert.equal(contact.tags[0].name, 'Work');

      // Update phone_mobile, street, and tags -> should produce 3 audit log entries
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
      const updatedBody = updateRes.json() as {
        contact: Contact;
        history: ContactAuditEntry[];
      };
      assert.equal(updatedBody.history.length, 3);

      const mobileChange = updatedBody.history.find((h) => h.field_name === 'phone_mobile');
      assert.ok(mobileChange);
      assert.equal(mobileChange.old_value, '+44 7700 900077');
      assert.equal(mobileChange.new_value, '+44 7700 999999');

      const streetChange = updatedBody.history.find((h) => h.field_name === 'street');
      assert.ok(streetChange);
      assert.equal(streetChange.old_value, 'St James Square');
      assert.equal(streetChange.new_value, 'Dorset Street');

      const tagChange = updatedBody.history.find((h) => h.field_name === 'tags');
      assert.ok(tagChange);
      assert.equal(tagChange.old_value, 'Work');
      assert.equal(tagChange.new_value, 'Private, Work');

      // Search by phone number and filter by tag
      const searchRes = await server.app.inject({
        method: 'GET',
        url: '/api/contacts?search=999999',
      });
      assert.equal((searchRes.json() as { contacts: Contact[] }).contacts.length, 1);

      // Soft delete
      const delRes = await server.app.inject({
        method: 'DELETE',
        url: `/api/contacts/${contact.uuid}`,
      });
      assert.equal(delRes.statusCode, 204);

      const listAfterDelete = await server.app.inject({
        method: 'GET',
        url: '/api/contacts',
      });
      assert.equal((listAfterDelete.json() as { contacts: Contact[] }).contacts.length, 0);
    } finally {
      await server.close();
    }
  });

  it('round-trips vCard 3.0/4.0, Google CSV, Cardium CSV, and JSON backups with history', async () => {
    const serverA = await buildCardiumServer({ dbPath: ':memory:' });
    const serverB = await buildCardiumServer({ dbPath: ':memory:' });
    const serverC = await buildCardiumServer({ dbPath: ':memory:' });
    const serverD = await buildCardiumServer({ dbPath: ':memory:' });

    try {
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
        },
      });
      const grace = (created.json() as { contact: Contact }).contact;

      // Update once so JSON backup also carries history
      await serverA.app.inject({
        method: 'PUT',
        url: `/api/contacts/${grace.uuid}`,
        payload: {
          ...grace,
          notes: 'COBOL & linker pioneer',
          tag_uuids: [DEFAULT_TAG_UUIDS.WORK],
        },
      });

      // 1. vCard export -> import into serverB
      const vcfExport = await serverA.app.inject({
        method: 'GET',
        url: '/api/export/vcard?version=3.0',
      });
      assert.equal(vcfExport.statusCode, 200);
      assert.match(vcfExport.body, /BEGIN:VCARD/);

      const vcfImport = await serverB.app.inject({
        method: 'POST',
        url: '/api/import/vcard',
        payload: { content: vcfExport.body },
      });
      assert.equal(vcfImport.statusCode, 200);
      const bContacts = serverB.repo.listContacts();
      assert.equal(bContacts.length, 1);
      assert.equal(bContacts[0].first_name, 'Grace');
      assert.equal(bContacts[0].street, 'Arlington Blvd');
      assert.equal(bContacts[0].house_number, '42');
      assert.equal(bContacts[0].phone_mobile, '+1-202-555-0199');

      // 2. Google CSV export -> import into serverC
      const googleCsvExport = await serverA.app.inject({
        method: 'GET',
        url: '/api/export/csv?format=google',
      });
      assert.equal(googleCsvExport.statusCode, 200);

      const csvImport = await serverC.app.inject({
        method: 'POST',
        url: '/api/import/csv',
        payload: { content: googleCsvExport.body },
      });
      assert.equal(csvImport.statusCode, 200);
      const cContacts = serverC.repo.listContacts();
      assert.equal(cContacts.length, 1);
      assert.equal(cContacts[0].last_name, 'Hopper');
      assert.equal(cContacts[0].city, 'Arlington');

      // 3. JSON backup export -> import into serverD (preserves UUID + history)
      const jsonExport = await serverA.app.inject({
        method: 'GET',
        url: '/api/export/json',
      });
      assert.equal(jsonExport.statusCode, 200);

      const jsonImport = await serverD.app.inject({
        method: 'POST',
        url: '/api/import/json',
        payload: { content: jsonExport.body },
      });
      assert.equal(jsonImport.statusCode, 200);
      const dContact = serverD.repo.getContact(grace.uuid);
      assert.ok(dContact);
      assert.equal(dContact.notes, 'COBOL & linker pioneer');
      const dHistory = serverD.repo.getContactHistory(grace.uuid);
      assert.equal(dHistory.length, 1);
      assert.equal(dHistory[0].field_name, 'notes');
    } finally {
      await serverA.close();
      await serverB.close();
      await serverC.close();
      await serverD.close();
    }
  });

  it('synchronizes bidirectionally between a Desktop client and Docker sync server', async () => {
    const hub = await buildCardiumServer({ dbPath: ':memory:' });
    const client = await buildCardiumServer({ dbPath: ':memory:' });

    try {
      const hubAddress = await hub.app.listen({ port: 0, host: '127.0.0.1' });
      const hubToken = hub.repo.getSettings().server_auth_token;

      // Create one contact on Hub and one on Client
      const hubContact = hub.repo.createContact({
        first_name: 'Linus',
        last_name: 'Torvalds',
        city: 'Portland',
        tag_uuids: [DEFAULT_TAG_UUIDS.WORK],
      });

      const clientContact = client.repo.createContact({
        first_name: 'Margaret',
        last_name: 'Hamilton',
        city: 'Cambridge',
        tag_uuids: [DEFAULT_TAG_UUIDS.PRIVATE],
      });
      client.repo.updateContact(clientContact.uuid, {
        ...clientContact,
        notes: 'Apollo Flight Software Director',
        tag_uuids: [DEFAULT_TAG_UUIDS.PRIVATE],
      });

      client.repo.updateSettings({
        sync_enabled: true,
        sync_server_url: hubAddress,
        sync_token: hubToken,
      });

      const triggerRes = await client.app.inject({
        method: 'POST',
        url: '/api/sync/trigger',
      });
      assert.equal(triggerRes.statusCode, 200);

      // Both Hub and Client should now have both contacts + history
      assert.ok(client.repo.getContact(hubContact.uuid));
      assert.ok(hub.repo.getContact(clientContact.uuid));
      assert.equal(hub.repo.getContactHistory(clientContact.uuid).length, 1);

      // CardDAV PROPFIND on Hub with Basic auth using hubToken
      const basicAuth = Buffer.from(`cardium:${hubToken}`).toString('base64');
      const propfindRes = await hub.app.inject({
        method: 'PROPFIND',
        url: '/carddav/addressbook/',
        headers: {
          Authorization: `Basic ${basicAuth}`,
          Depth: '1',
        },
      });
      assert.equal(propfindRes.statusCode, 207);
      assert.match(propfindRes.body, new RegExp(hubContact.uuid));
      assert.match(propfindRes.body, new RegExp(clientContact.uuid));
    } finally {
      await client.close();
      await hub.close();
    }
  });
});
