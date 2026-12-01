import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import {
  DEFAULT_TAG_UUIDS,
  formatPhoneNumber,
  formatPhoneOnChange,
  isValidEmail,
  toTelHref,
  type Contact,
  type DuplicateGroup,
} from '@cardium/shared';
import { buildCardiumServer } from '../app.js';

// Minimal valid 1x1 JPEG base64 payload for avatar tests
const SAMPLE_JPEG_B64 =
  '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=';
const SAMPLE_PHOTO_DATA_URL = `data:image/jpeg;base64,${SAMPLE_JPEG_B64}`;

describe('Cardium v0.2.0 features (email, avatars, birthdays .ics, bulk actions, duplicates & merge)', () => {
  it('stores, searches, audits, and syncs emails and contact photos', async () => {
    const hub = await buildCardiumServer({ dbPath: ':memory:' });
    const client = await buildCardiumServer({ dbPath: ':memory:' });
    try {
      const hubAddress = await hub.app.listen({ port: 0, host: '127.0.0.1' });

      const createRes = await client.app.inject({
        method: 'POST',
        url: '/api/contacts',
        payload: {
          first_name: 'Ada',
          last_name: 'Lovelace',
          email_private: 'ada@home.example',
          email_work: 'ada@analytical.example',
          photo: SAMPLE_PHOTO_DATA_URL,
          tag_uuids: [DEFAULT_TAG_UUIDS.PRIVATE],
        },
      });
      assert.equal(createRes.statusCode, 201);
      const created = (createRes.json() as { contact: Contact }).contact;
      assert.equal(created.email_private, 'ada@home.example');
      assert.equal(created.email_work, 'ada@analytical.example');
      assert.equal(created.photo, SAMPLE_PHOTO_DATA_URL);

      // Search by email works
      const searchRes = await client.app.inject({
        method: 'GET',
        url: '/api/contacts?search=analytical.example',
      });
      assert.equal((searchRes.json() as { contacts: Contact[] }).contacts.length, 1);

      // Updating email records audit history, while updating photo does not bloat history
      const updateRes = await client.app.inject({
        method: 'PUT',
        url: `/api/contacts/${created.uuid}`,
        payload: {
          ...created,
          email_work: 'ada@babbage.example',
          tag_uuids: [DEFAULT_TAG_UUIDS.PRIVATE],
        },
      });
      assert.equal(updateRes.statusCode, 200);
      const history = client.repo.getContactHistory(created.uuid);
      assert.equal(history.length, 1);
      assert.equal(history[0].field_name, 'email_work');
      assert.equal(history[0].old_value, 'ada@analytical.example');
      assert.equal(history[0].new_value, 'ada@babbage.example');

      // Syncs emails and photo to hub
      client.repo.updateSettings({ sync_server_url: hubAddress, sync_timeout_minutes: 0.5 });
      await client.syncService.runSync();
      const onHub = hub.repo.getContact(created.uuid);
      assert.equal(onHub?.email_private, 'ada@home.example');
      assert.equal(onHub?.email_work, 'ada@babbage.example');
      assert.equal(onHub?.photo, SAMPLE_PHOTO_DATA_URL);
    } finally {
      await client.close();
      await hub.close();
    }
  });

  it('round-trips EMAIL and PHOTO via vCard 3.0/4.0, CardDAV, and preserves photo on CSV import', async () => {
    const serverA = await buildCardiumServer({ dbPath: ':memory:' });
    const serverB = await buildCardiumServer({ dbPath: ':memory:' });
    const serverC = await buildCardiumServer({ dbPath: ':memory:' });
    try {
      const contact = serverA.repo.createContact({
        first_name: 'Grace',
        last_name: 'Hopper',
        birthday: '1906-12-09',
        email_private: 'grace@home.example',
        email_work: 'grace@navy.example',
        photo: SAMPLE_PHOTO_DATA_URL,
        tag_uuids: [DEFAULT_TAG_UUIDS.WORK],
      });

      // vCard 3.0 round-trip
      const v3 = await serverA.app.inject({ method: 'GET', url: '/api/export/vcard?version=3.0' });
      assert.match(v3.body, /EMAIL;TYPE=INTERNET,HOME:grace@home\.example/);
      assert.match(v3.body, /EMAIL;TYPE=INTERNET,WORK:grace@navy\.example/);
      assert.match(v3.body, /PHOTO;ENCODING=b;TYPE=JPEG:/);

      await serverB.app.inject({ method: 'POST', url: '/api/import/vcard', payload: { content: v3.body } });
      const bContact = serverB.repo.getContact(contact.uuid);
      assert.equal(bContact?.email_private, 'grace@home.example');
      assert.equal(bContact?.email_work, 'grace@navy.example');
      assert.equal(bContact?.photo, SAMPLE_PHOTO_DATA_URL);

      // vCard 4.0 round-trip via CardDAV PUT/GET
      const v4 = await serverA.app.inject({ method: 'GET', url: '/api/export/vcard?version=4.0' });
      assert.match(v4.body, /PHOTO:data:image\/jpeg;base64,/);

      const putRes = await serverC.app.inject({
        method: 'PUT',
        url: `/carddav/addressbook/${contact.uuid}.vcf`,
        headers: { 'content-type': 'text/vcard' },
        payload: v4.body,
      });
      assert.equal(putRes.statusCode, 201);
      const getCardDav = await serverC.app.inject({
        method: 'GET',
        url: `/carddav/addressbook/${contact.uuid}.vcf`,
      });
      assert.equal(getCardDav.statusCode, 200);
      assert.match(getCardDav.body, /PHOTO;ENCODING=b;TYPE=JPEG:/);

      // Cardium CSV export + re-import over existing contact preserves photo and updates emails
      const csvRes = await serverA.app.inject({ method: 'GET', url: '/api/export/csv?format=cardium' });
      assert.match(csvRes.body, /email_private,email_work/);
      assert.match(csvRes.body, /grace@home\.example,grace@navy\.example/);
      await serverB.app.inject({ method: 'POST', url: '/api/import/csv', payload: { content: csvRes.body } });
      assert.equal(serverB.repo.getContact(contact.uuid)?.photo, SAMPLE_PHOTO_DATA_URL);

      // Google CSV export + import preserves both emails
      const googleCsv = await serverA.app.inject({ method: 'GET', url: '/api/export/csv?format=google' });
      const serverD = await buildCardiumServer({ dbPath: ':memory:' });
      try {
        await serverD.app.inject({ method: 'POST', url: '/api/import/csv', payload: { content: googleCsv.body } });
        const dList = serverD.repo.listContacts();
        assert.equal(dList.length, 1);
        assert.equal(dList[0].email_private, 'grace@home.example');
        assert.equal(dList[0].email_work, 'grace@navy.example');
      } finally {
        await serverD.close();
      }
    } finally {
      await serverA.close();
      await serverB.close();
      await serverC.close();
    }
  });

  it('serves a valid birthdays .ics feed and enforces server_auth_token when set', async () => {
    const server = await buildCardiumServer({ dbPath: ':memory:' });
    try {
      server.repo.createContact({
        first_name: 'Alan',
        last_name: 'Turing',
        birthday: '1912-06-23',
        tag_uuids: [],
      });
      server.repo.createContact({
        first_name: 'No',
        last_name: 'Birthday',
        tag_uuids: [],
      });

      const openRes = await server.app.inject({ method: 'GET', url: '/api/birthdays.ics' });
      assert.equal(openRes.statusCode, 200);
      assert.match(openRes.headers['content-type'] as string, /text\/calendar/);
      assert.match(openRes.body, /BEGIN:VCALENDAR/);
      assert.match(openRes.body, /DTSTART;VALUE=DATE:19120623/);
      assert.match(openRes.body, /RRULE:FREQ=YEARLY/);
      assert.match(openRes.body, /Alan Turing \(1912\)/);
      assert.doesNotMatch(openRes.body, /No Birthday/);

      // Enable token auth and verify query ?token= works
      server.repo.updateSettings({ server_auth_token: 'secret-ics-token' });
      const denied = await server.app.inject({ method: 'GET', url: '/api/birthdays.ics' });
      assert.equal(denied.statusCode, 401);
      const allowed = await server.app.inject({ method: 'GET', url: '/api/birthdays.ics?token=secret-ics-token' });
      assert.equal(allowed.statusCode, 200);
      assert.match(allowed.body, /Alan Turing/);
    } finally {
      await server.close();
    }
  });

  it('executes bulk actions and detects & merges duplicate contacts', async () => {
    const server = await buildCardiumServer({ dbPath: ':memory:' });
    try {
      const folder = server.repo.createFolder('Team');
      const c1 = server.repo.createContact({
        first_name: 'Linus',
        last_name: 'Torvalds',
        phone_mobile: '+49 170 9876543',
        tag_uuids: [DEFAULT_TAG_UUIDS.PRIVATE],
      });
      const c2 = server.repo.createContact({
        first_name: 'Linus',
        last_name: 'T.',
        phone_mobile: '0170 9876543',
        email_work: 'linus@kernel.example',
        city: 'Portland',
        tag_uuids: [DEFAULT_TAG_UUIDS.WORK],
      });
      const c3 = server.repo.createContact({
        first_name: 'Margaret',
        last_name: 'Hamilton',
        email_private: 'margaret@mit.example',
        tag_uuids: [],
      });

      // Bulk move folder
      const moveRes = await server.app.inject({
        method: 'POST',
        url: '/api/contacts/bulk',
        payload: { action: 'move_folder', contact_uuids: [c1.uuid, c3.uuid], folder_uuid: folder.uuid },
      });
      assert.equal(moveRes.statusCode, 200);
      assert.equal((moveRes.json() as { affected: number }).affected, 2);
      assert.equal(server.repo.getContact(c1.uuid)?.folder_uuid, folder.uuid);
      assert.equal(server.repo.getContact(c3.uuid)?.folder_uuid, folder.uuid);

      // Bulk add tag
      const tagRes = await server.app.inject({
        method: 'POST',
        url: '/api/contacts/bulk',
        payload: { action: 'add_tag', contact_uuids: [c3.uuid], tag_uuid: DEFAULT_TAG_UUIDS.WORK },
      });
      assert.equal(tagRes.statusCode, 200);
      assert.equal(server.repo.getContact(c3.uuid)?.tags.length, 1);

      // Bulk export selected vCard
      const vcfSel = await server.app.inject({
        method: 'POST',
        url: '/api/contacts/export/vcard',
        payload: { uuids: [c1.uuid, c3.uuid], version: '3.0' },
      });
      assert.equal(vcfSel.statusCode, 200);
      assert.match(vcfSel.body, /Linus Torvalds/);
      assert.match(vcfSel.body, /Margaret Hamilton/);
      assert.doesNotMatch(vcfSel.body, /linus@kernel\.example/);

      // Duplicate detection matches c1 and c2 by trailing 8 phone digits (0170 9876543 vs +49 170 9876543)
      const dupRes = await server.app.inject({ method: 'GET', url: '/api/contacts/duplicates' });
      assert.equal(dupRes.statusCode, 200);
      const groups = (dupRes.json() as { groups: DuplicateGroup[] }).groups;
      assert.equal(groups.length, 1);
      assert.ok(groups[0].reasons.includes('phone'));
      assert.equal(groups[0].contacts.length, 2);

      // Merge c1 and c2 into c1
      const mergeRes = await server.app.inject({
        method: 'POST',
        url: '/api/contacts/merge',
        payload: {
          primary_uuid: c1.uuid,
          duplicate_uuids: [c2.uuid],
          merged_input: {
            first_name: 'Linus',
            last_name: 'Torvalds',
            phone_mobile: '+49 170 9876543',
            email_work: 'linus@kernel.example',
            city: 'Portland',
            folder_uuid: folder.uuid,
            tag_uuids: [DEFAULT_TAG_UUIDS.PRIVATE, DEFAULT_TAG_UUIDS.WORK],
          },
        },
      });
      assert.equal(mergeRes.statusCode, 200);
      const merged = (mergeRes.json() as { contact: Contact }).contact;
      assert.equal(merged.email_work, 'linus@kernel.example');
      assert.equal(merged.city, 'Portland');
      assert.equal(merged.tags.length, 2);
      assert.equal(server.repo.getContact(c2.uuid), null);

      // Bulk delete c3
      const delRes = await server.app.inject({
        method: 'POST',
        url: '/api/contacts/bulk',
        payload: { action: 'delete', contact_uuids: [c3.uuid] },
      });
      assert.equal(delRes.statusCode, 200);
      assert.equal(server.repo.getContact(c3.uuid), null);
    } finally {
      await server.close();
    }
  });

  it('auto-spaces phone numbers, keeps dialable tel: links, and validates emails with @', async () => {
    // Phone formatting helpers
    assert.equal(formatPhoneNumber('+491701234567'), '+49 170 1234567');
    assert.equal(formatPhoneNumber('+4930123456'), '+49 30 123456');
    assert.equal(formatPhoneNumber('01701234567'), '0170 1234567');
    assert.equal(formatPhoneNumber('+44 7700 900077'), '+44 7700 900077');
    assert.equal(formatPhoneNumber('+1-202-555-0101'), '+1-202-555-0101');
    assert.equal(formatPhoneOnChange('+4', '+49'), '+49 ');
    assert.equal(formatPhoneOnChange('+49 17', '+49 170'), '+49 170 ');
    assert.equal(formatPhoneOnChange('+49 ', '+49'), '+49');
    assert.equal(toTelHref('+49 170 1234567'), 'tel:+491701234567');

    // Email validation helper
    assert.equal(isValidEmail('ada@example.com'), true);
    assert.equal(isValidEmail('work'), false);
    assert.equal(isValidEmail('ada.example.com'), false);
    assert.equal(isValidEmail('@'), false);
    assert.equal(isValidEmail('ada@'), false);
    assert.equal(isValidEmail('@example.com'), false);

    const server = await buildCardiumServer({ dbPath: ':memory:' });
    try {
      // Unspaced phone numbers are auto-spaced on create across mobile, home, and work
      const createOk = await server.app.inject({
        method: 'POST',
        url: '/api/contacts',
        payload: {
          first_name: 'Max',
          last_name: 'Mustermann',
          phone_mobile: '+491701234567',
          phone_home: '+4930123456',
          phone_work: '01709876543',
          email_private: 'max@beispiel.de',
        },
      });
      assert.equal(createOk.statusCode, 201);
      const created = (createOk.json() as { contact: Contact }).contact;
      assert.equal(created.phone_mobile, '+49 170 1234567');
      assert.equal(created.phone_home, '+49 30 123456');
      assert.equal(created.phone_work, '0170 9876543');

      // Plain words / missing @ are rejected on create, update, and merge
      for (const badEmail of ['keine', 'ada.example.com', '@', 'ada@', '@example.com']) {
        const badCreate = await server.app.inject({
          method: 'POST',
          url: '/api/contacts',
          payload: { first_name: 'Bad', last_name: 'Email', email_private: badEmail },
        });
        assert.equal(badCreate.statusCode, 400);

        const badUpdate = await server.app.inject({
          method: 'PUT',
          url: `/api/contacts/${created.uuid}`,
          payload: { first_name: 'Max', last_name: 'Mustermann', email_work: badEmail },
        });
        assert.equal(badUpdate.statusCode, 400);
      }

      const dup = server.repo.createContact({ first_name: 'Max', last_name: 'M.' });
      const badMerge = await server.app.inject({
        method: 'POST',
        url: '/api/contacts/merge',
        payload: {
          primary_uuid: created.uuid,
          duplicate_uuids: [dup.uuid],
          merged_input: { first_name: 'Max', last_name: 'Mustermann', email_private: 'not-an-email' },
        },
      });
      assert.equal(badMerge.statusCode, 400);

      // CSV & vCard imports discard non-@ words in email fields without dropping the contact
      const csvImport = await server.app.inject({
        method: 'POST',
        url: '/api/import/csv',
        payload: {
          content: 'first_name,last_name,email_private,email_work\nErika,Muster,keine,erika@firma.de\n',
        },
      });
      assert.equal(csvImport.statusCode, 200);
      assert.equal(csvImport.json().summary.imported, 1);
      const erika = server.repo.listContacts({ search: 'Erika' })[0];
      assert.equal(erika?.email_private, '');
      assert.equal(erika?.email_work, 'erika@firma.de');

      const vcfImport = await server.app.inject({
        method: 'POST',
        url: '/api/import/vcard',
        payload: {
          content:
            'BEGIN:VCARD\r\nVERSION:3.0\r\nN:Doe;Jane;;;\r\nFN:Jane Doe\r\nEMAIL;TYPE=HOME:notanemail\r\nEMAIL;TYPE=WORK:jane@work.example\r\nEND:VCARD\r\n',
        },
      });
      assert.equal(vcfImport.statusCode, 200);
      assert.equal(vcfImport.json().summary.imported, 1);
      const jane = server.repo.listContacts({ search: 'Jane' })[0];
      assert.equal(jane?.email_private, '');
      assert.equal(jane?.email_work, 'jane@work.example');
    } finally {
      await server.close();
    }
  });

  it('tracks first-start setup_completed and auto-completes on upgraded populated databases', async () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'cardium-onboarding-test-'));
    const dbPath = join(tempDir, 'cardium.db');
    try {
      // Fresh DB starts with setup_completed: false
      const firstRun = await buildCardiumServer({ dbPath });
      assert.equal(firstRun.repo.getSettings().setup_completed, false);

      // Completing setup via API sets setup_completed: true
      const putRes = await firstRun.app.inject({
        method: 'PUT',
        url: '/api/settings',
        payload: { setup_completed: true },
      });
      assert.equal(putRes.statusCode, 200);
      assert.equal(putRes.json().settings.setup_completed, true);

      // Simulate an existing pre-onboarding database with contacts and no setup_completed key
      firstRun.repo.createContact({ first_name: 'Existing', last_name: 'User' });
      firstRun.db.prepare(`DELETE FROM settings WHERE key = 'setup_completed'`).run();
      await firstRun.close();

      // Reopening the populated DB must auto-migrate setup_completed to true
      const upgraded = await buildCardiumServer({ dbPath });
      try {
        assert.equal(upgraded.repo.getSettings().setup_completed, true);
      } finally {
        await upgraded.close();
      }
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('deletes individual, per-contact, and global change history and syncs deletions', async () => {
    const hub = await buildCardiumServer({ dbPath: ':memory:' });
    const client = await buildCardiumServer({ dbPath: ':memory:' });
    try {
      const hubAddress = await hub.app.listen({ port: 0, host: '127.0.0.1' });
      client.repo.updateSettings({ sync_server_url: hubAddress, sync_timeout_minutes: 0.5 });

      const c1 = client.repo.createContact({
        first_name: 'Ada',
        last_name: 'Lovelace',
        city: 'London',
        notes: 'v1',
      });
      client.repo.updateContact(c1.uuid, {
        first_name: 'Ada',
        last_name: 'Lovelace',
        city: 'Bristol',
        notes: 'v2',
      });
      const c2 = client.repo.createContact({
        first_name: 'Alan',
        last_name: 'Turing',
        city: 'London',
      });
      client.repo.updateContact(c2.uuid, {
        first_name: 'Alan',
        last_name: 'Turing',
        city: 'Manchester',
      });

      await client.syncService.runSync();
      assert.equal(hub.repo.getContactHistory(c1.uuid).length, 2);
      assert.equal(hub.repo.getContactHistory(c2.uuid).length, 1);

      // Delete a single history entry on c1
      const c1History = client.repo.getContactHistory(c1.uuid);
      const delOne = await client.app.inject({
        method: 'DELETE',
        url: `/api/contacts/${c1.uuid}/history/${c1History[0].uuid}`,
      });
      assert.equal(delOne.statusCode, 200);
      assert.equal(delOne.json().history.length, 1);

      // Sync propagates single-entry deletion to hub
      await client.syncService.runSync();
      assert.equal(hub.repo.getContactHistory(c1.uuid).length, 1);

      // Clear remaining history on c1
      const clearC1 = await client.app.inject({
        method: 'DELETE',
        url: `/api/contacts/${c1.uuid}/history`,
      });
      assert.equal(clearC1.statusCode, 200);
      assert.equal(clearC1.json().deleted, 1);
      assert.equal(client.repo.getContactHistory(c1.uuid).length, 0);
      assert.equal(client.repo.getContactHistory(c2.uuid).length, 1);

      // Clear entire global history across all contacts
      const clearAll = await client.app.inject({
        method: 'DELETE',
        url: '/api/history',
      });
      assert.equal(clearAll.statusCode, 200);
      assert.equal(clearAll.json().deleted, 1);
      assert.equal(client.repo.getContactHistory(c2.uuid).length, 0);
      assert.equal(client.repo.getStats().history, 0);

      // Sync propagates all deletions to hub without resurrecting deleted entries
      await client.syncService.runSync();
      assert.equal(hub.repo.getContactHistory(c1.uuid).length, 0);
      assert.equal(hub.repo.getContactHistory(c2.uuid).length, 0);
      assert.equal(hub.repo.getStats().history, 0);
    } finally {
      await client.close();
      await hub.close();
    }
  });
});
