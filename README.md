# Cardium Address Book

**Cardium Address Book** is a clean, self-hostable, and offline-first personal address book inspired by **Trilium Notes (TriliumNext)**. Built from a single TypeScript monorepo, it runs identically as a **Docker Web Application / Sync Server** and as a standalone **Desktop Application for Windows and Linux**.

---

## Features

- **Trilium-Style 3-Column Interface:**
  - **Left Sidebar:** Quick navigation, color-coded tags (`Private` & `Work` pre-installed, freely extensible), sync status indicator, and Settings.
  - **Middle Column:** Real-time full-text search across names, phone numbers, addresses, tags, and notes, plus multi-field sorting (`Last Name`, `First Name`, `City`, `Birthday`, `Last Modified`).
  - **Right Column:** Structured contact view/editor alongside an automatic per-field **Change History (Audit Log)** showing previous phone numbers, addresses, tags, and notes.
- **English Default + Multi-Language UI (i18n):**
  - Entire application, default tags, code, and documentation default to **English**.
  - Switchable in **Settings → General → Language** (`English` and `Deutsch` included, easily extensible via JSON dictionaries).
- **Light, Dark & System Themes:** Switchable anytime in **Settings → General**.
- **Offline-First Desktop & Optional Docker Sync:**
  - Desktop apps store everything locally in a single SQLite file (`node:sqlite`) and work 100% offline without a server.
  - Optionally connect any number of Desktop clients to a self-hosted Docker instance for incremental bidirectional Pull/Push sync (Last-Write-Wins for contacts/tags + additive UUID merge for audit history).
- **Smartphone & Cross-Platform Import / Export:**
  - **vCard (`.vcf` 3.0 & 4.0):** Import and export compatible with Android, iOS (Apple Contacts), and Google Contacts.
  - **CSV:** Import and export supporting both Cardium CSV and Google Contacts CSV formats.
  - **JSON & SQLite Backup:** Complete lossless JSON backup/restore (including UUIDs, tags, and full change history) plus one-click binary `.db` snapshots.
  - **CardDAV Endpoint:** Built-in `/carddav/addressbook/` endpoint for live smartphone synchronization with iOS Contacts and Android (*DAVx⁵*).

---

## Monorepo Structure

```text
cardium/
├── packages/
│   ├── shared/      # Shared TypeScript types, audit definitions, sync payloads & validators
│   ├── backend/     # Fastify REST API, SQLite repository, Audit Log, Sync, Import/Export & CardDAV
│   ├── frontend/    # React + Vite + Tailwind v4 UI in Trilium style with i18n (EN/DE)
│   └── desktop/     # Electron wrapper for Windows & Linux (runs embedded backend + local SQLite)
├── Dockerfile
├── docker-compose.yml
├── package.json
└── tsconfig.base.json
```

---

## Getting Started (Local Development)

### Prerequisites

- **Node.js >= 22.13** (uses Node's built-in `node:sqlite` — no native C++ compilation required)
- **npm**

### Install & Run

```bash
npm install
npm run build:web
npm run dev
```

- Frontend dev server: `http://localhost:5173`
- Backend API server: `http://localhost:4180`

### Run Tests & Typechecks

```bash
npm run typecheck
npm test
```

---

## Docker Deployment (Web App + Optional Sync & CardDAV Server)

```bash
docker compose up -d --build
```

Open `http://localhost:4180` in your browser. All data is persisted in the `cardium_data` Docker volume (`/app/data/cardium.db`).

To connect a Desktop app or CardDAV client:
1. Open **Settings → Synchronization** in the Docker web UI (or set `CARDIUM_SYNC_TOKEN` in `docker-compose.yml`).
2. Copy the **Server Auth Token**.
3. Paste the server URL and token into your Desktop app under **Settings → Synchronization**, or configure your smartphone's CardDAV client with `http://<your-host>:4180/carddav/addressbook/`.

---

## Building Desktop Apps (Windows & Linux)

```bash
# Build Linux packages (AppImage & tar.gz)
npm run desktop:dist:linux

# Build Windows packages (NSIS Setup Installer .exe & single-file Portable .exe)
npm run desktop:dist:win
```

Packaged installers and standalone binaries are written to `packages/desktop/release/`:
- **Windows Setup Installer:** `Cardium-Address-Book-Setup-0.1.0.exe` (standard Windows installer with Start Menu & Desktop shortcuts and Uninstaller)
- **Windows Portable Single-File:** `Cardium-Address-Book-Portable-0.1.0.exe`
- **Linux AppImage:** `Cardium-Address-Book-0.1.0-linux-x86_64.AppImage`
- **Linux Archive:** `Cardium-Address-Book-0.1.0-linux-x64.tar.gz`
