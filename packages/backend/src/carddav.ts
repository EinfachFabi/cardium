import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { CardiumRepository } from './repository.js';
import { parseVCards, serializeContactToVCard } from './vcard.js';

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function makeEtag(updatedAt: string): string {
  return `"${Buffer.from(updatedAt).toString('hex')}"`;
}

function checkCardDavAuth(req: FastifyRequest, reply: FastifyReply, expectedToken: string): boolean {
  if (!expectedToken) return true;

  const auth = req.headers.authorization;
  if (!auth) {
    reply
      .header('WWW-Authenticate', 'Basic realm="Cardium CardDAV"')
      .code(401)
      .send('Authentication required');
    return false;
  }

  if (auth.startsWith('Bearer ')) {
    const token = auth.slice(7).trim();
    if (token === expectedToken) return true;
  } else if (auth.startsWith('Basic ')) {
    const decoded = Buffer.from(auth.slice(6).trim(), 'base64').toString('utf8');
    const colonIdx = decoded.indexOf(':');
    const password = colonIdx >= 0 ? decoded.slice(colonIdx + 1) : decoded;
    if (password === expectedToken) return true;
  }

  reply
    .header('WWW-Authenticate', 'Basic realm="Cardium CardDAV"')
    .code(401)
    .send('Invalid credentials');
  return false;
}

/**
 * Registers CardDAV endpoints for native iOS Contacts & Android DAVx5 compatibility:
 * - /.well-known/carddav -> redirects to /carddav/
 * - PROPFIND / REPORT / OPTIONS on /carddav/ and /carddav/addressbook/
 * - GET / PUT / DELETE on /carddav/addressbook/:vcfFile
 */
export function registerCardDavRoutes(app: FastifyInstance, repo: CardiumRepository): void {
  // Enable WebDAV/CardDAV HTTP verbs in Fastify v5
  app.addHttpMethod('PROPFIND', { hasBody: true });
  app.addHttpMethod('REPORT', { hasBody: true });

  // Add XML & vCard content-type parsers so Fastify accepts WebDAV/CardDAV payloads
  app.addContentTypeParser(
    ['application/xml', 'text/xml', 'text/vcard', 'text/x-vcard'],
    { parseAs: 'string' },
    (_req, body, done) => {
      done(null, body);
    },
  );

  const davHeaders = {
    DAV: '1, 2, 3, addressbook',
    Allow: 'OPTIONS, GET, HEAD, PUT, DELETE, PROPFIND, REPORT',
  };

  app.addHook('onSend', async (req, reply) => {
    if (req.url.startsWith('/carddav') || req.url.startsWith('/.well-known/carddav')) {
      reply.header('DAV', davHeaders.DAV);
      reply.header('Allow', davHeaders.Allow);
    }
  });

  app.get('/.well-known/carddav', async (_req, reply) => {
    return reply.redirect('/carddav/', 301);
  });

  // Principal & Home-Set discovery on /carddav and /carddav/
  for (const rootPath of ['/carddav', '/carddav/']) {
    app.route({
      method: ['PROPFIND'],
      url: rootPath,
      handler: async (req, reply) => {
        const token = repo.getSettings().server_auth_token;
        if (!checkCardDavAuth(req, reply, token)) return;

        const xml = `<?xml version="1.0" encoding="utf-8"?>
<d:multistatus xmlns:d="DAV:" xmlns:card="urn:ietf:params:xml:ns:carddav">
  <d:response>
    <d:href>/carddav/</d:href>
    <d:propstat>
      <d:prop>
        <d:resourcetype><d:collection/><d:principal/></d:resourcetype>
        <d:current-user-principal><d:href>/carddav/</d:href></d:current-user-principal>
        <card:addressbook-home-set><d:href>/carddav/addressbook/</d:href></card:addressbook-home-set>
        <d:displayname>Cardium Principal</d:displayname>
      </d:prop>
      <d:status>HTTP/1.1 200 OK</d:status>
    </d:propstat>
  </d:response>
</d:multistatus>`;
        return reply
          .headers(davHeaders)
          .type('application/xml; charset=utf-8')
          .code(207)
          .send(xml);
      },
    });
  }

  // Addressbook collection PROPFIND & REPORT
  for (const abPath of ['/carddav/addressbook', '/carddav/addressbook/']) {
    app.route({
      method: ['PROPFIND'],
      url: abPath,
      handler: async (req, reply) => {
        const token = repo.getSettings().server_auth_token;
        if (!checkCardDavAuth(req, reply, token)) return;

        const depth = String(req.headers.depth ?? '1');
        const contacts = repo.listContacts();
        const latestUpdate =
          contacts.reduce((max, c) => (c.updated_at > max ? c.updated_at : max), '') ||
          '2020-01-01T00:00:00.000Z';

        const itemResponses =
          depth === '0'
            ? ''
            : contacts
                .map(
                  (c) => `  <d:response>
    <d:href>/carddav/addressbook/${encodeURIComponent(c.uuid)}.vcf</d:href>
    <d:propstat>
      <d:prop>
        <d:getetag>${escapeXml(makeEtag(c.updated_at))}</d:getetag>
        <d:getcontenttype>text/vcard; charset=utf-8</d:getcontenttype>
      </d:prop>
      <d:status>HTTP/1.1 200 OK</d:status>
    </d:propstat>
  </d:response>`,
                )
                .join('\n');

        const xml = `<?xml version="1.0" encoding="utf-8"?>
<d:multistatus xmlns:d="DAV:" xmlns:card="urn:ietf:params:xml:ns:carddav" xmlns:cs="http://calendarserver.org/ns/">
  <d:response>
    <d:href>/carddav/addressbook/</d:href>
    <d:propstat>
      <d:prop>
        <d:resourcetype><d:collection/><card:addressbook/></d:resourcetype>
        <d:displayname>Cardium Address Book</d:displayname>
        <cs:getctag>${escapeXml(makeEtag(latestUpdate))}</cs:getctag>
      </d:prop>
      <d:status>HTTP/1.1 200 OK</d:status>
    </d:propstat>
  </d:response>
${itemResponses}
</d:multistatus>`;

        return reply
          .headers(davHeaders)
          .type('application/xml; charset=utf-8')
          .code(207)
          .send(xml);
      },
    });

    app.route({
      method: ['REPORT'],
      url: abPath,
      handler: async (req, reply) => {
        const token = repo.getSettings().server_auth_token;
        if (!checkCardDavAuth(req, reply, token)) return;

        const bodyXml = typeof req.body === 'string' ? req.body : '';
        const hrefMatches = Array.from(
          bodyXml.matchAll(/<(?:\w+:)?href[^>]*>([^<]+)<\/(?:\w+:)?href>/gi),
        ).map((m) => decodeURIComponent(m[1].trim()));

        let contacts = repo.listContacts();
        if (hrefMatches.length > 0) {
          const requestedUuids = new Set(
            hrefMatches
              .map((href) => href.split('/').pop()?.replace(/\.vcf$/i, '') ?? '')
              .filter(Boolean),
          );
          contacts = contacts.filter((c) => requestedUuids.has(c.uuid));
        }

        const responses = contacts
          .map((c) => {
            const vcard = serializeContactToVCard(c, '3.0');
            return `  <d:response>
    <d:href>/carddav/addressbook/${encodeURIComponent(c.uuid)}.vcf</d:href>
    <d:propstat>
      <d:prop>
        <d:getetag>${escapeXml(makeEtag(c.updated_at))}</d:getetag>
        <card:address-data>${escapeXml(vcard)}</card:address-data>
      </d:prop>
      <d:status>HTTP/1.1 200 OK</d:status>
    </d:propstat>
  </d:response>`;
          })
          .join('\n');

        const xml = `<?xml version="1.0" encoding="utf-8"?>
<d:multistatus xmlns:d="DAV:" xmlns:card="urn:ietf:params:xml:ns:carddav">
${responses}
</d:multistatus>`;

        return reply
          .headers(davHeaders)
          .type('application/xml; charset=utf-8')
          .code(207)
          .send(xml);
      },
    });
  }

  // Individual vCard GET / PUT / DELETE
  app.get<{ Params: { item: string } }>('/carddav/addressbook/:item', async (req, reply) => {
    const token = repo.getSettings().server_auth_token;
    if (!checkCardDavAuth(req, reply, token)) return;

    const uuid = req.params.item.replace(/\.vcf$/i, '');
    const contact = repo.getContact(uuid);
    if (!contact) {
      return reply.code(404).send('Not found');
    }

    const vcard = serializeContactToVCard(contact, '3.0');
    return reply
      .headers(davHeaders)
      .header('ETag', makeEtag(contact.updated_at))
      .type('text/vcard; charset=utf-8')
      .send(vcard);
  });

  app.put<{ Params: { item: string } }>('/carddav/addressbook/:item', async (req, reply) => {
    const token = repo.getSettings().server_auth_token;
    if (!checkCardDavAuth(req, reply, token)) return;

    const urlUuid = req.params.item.replace(/\.vcf$/i, '');
    const rawVCard = typeof req.body === 'string' ? req.body : '';
    const parsedList = parseVCards(rawVCard);
    if (parsedList.length === 0) {
      return reply.code(400).send('Invalid vCard payload');
    }

    const parsed = parsedList[0];
    const tagUuids = parsed.tagNames.map((name) => repo.findOrCreateTagByName(name).tag.uuid);
    const targetUuid =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(urlUuid)
        ? urlUuid.toLowerCase()
        : parsed.uuid;

    const { contact, action } = repo.upsertContactFromImport(targetUuid, {
      ...parsed.input,
      tag_uuids: tagUuids,
    });

    return reply
      .headers(davHeaders)
      .header('ETag', makeEtag(contact.updated_at))
      .code(action === 'imported' ? 201 : 204)
      .send();
  });

  app.delete<{ Params: { item: string } }>('/carddav/addressbook/:item', async (req, reply) => {
    const token = repo.getSettings().server_auth_token;
    if (!checkCardDavAuth(req, reply, token)) return;

    const uuid = req.params.item.replace(/\.vcf$/i, '');
    const deleted = repo.deleteContact(uuid);
    if (!deleted) {
      return reply.code(404).send('Not found');
    }
    return reply.headers(davHeaders).code(204).send();
  });
}
