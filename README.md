<h1 align="center">
  <img src="packages/frontend/public/favicon.svg" alt="Cardium Logo" width="32" height="32" align="absmiddle" /> Cardium
</h1>

<p align="center">
  A self-hosted, offline-first personal address book for Web, Docker, Windows, and Linux,<br />
  with local SQLite storage, instance-to-instance sync, and CardDAV support on port <code>4180</code>.
</p>

---

## Features

- **Guided First-Start Setup:** Quick welcome wizard on first launch to pick your language and theme, import contacts, or connect to an existing Cardium server.
- **Three-Column & Mobile Layout:** Collapsible sidebar with 2-level folders and tags, searchable contact list, and full details — automatically adapting to smartphones.
- **Rich Contacts & Smart Input:** Store private/work emails (`@` validated), auto-spaced phone numbers with click-to-call, addresses, birthdays, notes, and avatars.
- **Bulk Actions & Context Menu:** Select multiple contacts on hover or via `Shift+Click` to move, tag, export, or delete using compact toolbar icons or right-click menu.
- **Duplicate Detection & Merge:** Find duplicate contacts by name, phone number, or email and merge them cleanly into a single record.
- **Upcoming Birthdays & `.ics` Feed:** Dedicated birthdays view with turning ages plus a read-only `/api/birthdays.ics` calendar feed for external calendar apps.
- **Live Sync & CardDAV:** Real-time bidirectional sync between Desktop and Docker instances, plus built-in `/carddav/addressbook/` support for iOS and Android.
- **Import, Export & Backups:** Supports vCard (`.vcf` 3.0/4.0), CSV (Cardium & Google Contacts), lossless JSON backups, and SQLite `.db` snapshots.
- **Change History:** Automatic field-level audit log with options to delete individual entries, clear a contact's history, or clear all history.
- **Themes, Zoom & Shortcuts:** Six color themes, adjustable view zoom (`80%`–`175%`), keyboard shortcuts, and English/German UI.

---

## Desktop App (Windows & Linux)

Pre-built installers and standalone binaries are available on the [Releases](https://github.com/EinfachFabi/cardium/releases) page:

- Windows Setup Installer: `Cardium-Address-Book-Setup-<version>.exe`
- Windows Portable Single-File: `Cardium-Address-Book-Portable-<version>.exe`
- Linux AppImage: `Cardium-Address-Book-<version>-linux-x86_64.AppImage`
- Linux Archive: `Cardium-Address-Book-<version>-linux-x64.tar.gz`

Desktop apps store all contacts locally in a single SQLite database (`node:sqlite`), launch with a startup loading indicator, and support update checks and installation under `Settings -> Info & Updates`.

---

## Run with Docker

Cardium runs in a single container on port `4180` and stores its SQLite database in `/app/data/cardium.db`. Multi-architecture images (`linux/amd64` and `linux/arm64`) are published to the GitHub Container Registry (`ghcr.io`).

### Option 1: `docker run` (Pre-built Image)

```bash
docker run -d \
  --name cardium-address-book \
  -p 4180:4180 \
  -v cardium_data:/app/data \
  -e PORT=4180 \
  --restart unless-stopped \
  ghcr.io/einfachfabi/cardium:latest
```

Then open <http://localhost:4180> in your browser.

### Option 2: `docker compose` (Pre-built Image)

Save this as `docker-compose.yml` and run `docker compose up -d`:

```yaml
services:
  cardium:
    image: ghcr.io/einfachfabi/cardium:latest
    container_name: cardium-address-book
    ports:
      - "4180:4180"
    volumes:
      - cardium_data:/app/data
    environment:
      - PORT=4180
      - DB_PATH=/app/data/cardium.db
    restart: unless-stopped

volumes:
  cardium_data:
```

### Option 3: Build Locally with Docker Compose

If you cloned this repository and want to build the image locally:

```bash
git clone https://github.com/EinfachFabi/cardium.git
cd cardium
docker compose up -d --build
```

Then open <http://localhost:4180>.

---

## Configuration (Environment Variables)

| Variable             | Default                | Description                                                   |
| -------------------- | ---------------------- | ------------------------------------------------------------- |
| `PORT`               | `4180`                 | HTTP server port                                              |
| `DB_PATH`            | `/app/data/cardium.db` | Path to the SQLite database file                              |
| `CARDIUM_SYNC_TOKEN`      | *(empty)*              | Optional bearer token to restrict Sync and CardDAV endpoints        |
| `CARDIUM_SYNC_SERVER_URL` | *(empty)*              | Optional remote Cardium server URL for automatic upstream live sync |

### Database Backup

```bash
docker cp cardium-address-book:/app/data/cardium.db ./cardium-backup.db
```

---

## Local Development (Without Docker)

Requires Node.js >= 22.13 (uses Node's built-in `node:sqlite`, no native C++ compilation required).

```bash
npm install
npm run dev                  # Fastify API on :4180, Vite dev server on :5173
npm test                     # Run backend integration tests (node:test)
npm run typecheck            # Typecheck all workspace packages
npm run build                # Build shared, backend, frontend, and desktop bundles
npm start                    # Start the production server on http://localhost:4180
npm run desktop:dist:linux   # Build Linux AppImage and tar.gz into packages/desktop/release/
npm run desktop:dist:win     # Build Windows Setup and Portable .exe into packages/desktop/release/
```

### Project Structure

```text
packages/
  shared/            Shared TypeScript types, audit definitions, sync payloads & validators
  backend/           Fastify REST API, SQLite repository, Audit Log, Sync, Import/Export & CardDAV
  frontend/          React + Vite + Tailwind v4 UI with multi-theme & i18n (EN/DE)
  desktop/           Electron wrapper for Windows & Linux (embedded backend + local SQLite)
Dockerfile           Multi-stage production container image (node:24-slim)
docker-compose.yml   Local Docker Compose setup
```
