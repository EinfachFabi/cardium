# Cardium Address Book

**Cardium Address Book** is a clean, self-hostable, and offline-first personal address book. Built from a single TypeScript monorepo, it runs identically as a **Docker Web Application / Sync Server** and as a standalone **Desktop Application for Windows and Linux**.

---

## Features

- **Clean 3-Column Interface:**
  - **Left Sidebar:** Fixed-width collapsible tree sidebar with 2-level nested **Folders** (always expanded on startup; create, rename, move via drag-and-drop or menu, delete with confirmation dialog), color-coded **Tags** (`Private` & `Work` pre-installed, freely extensible) underneath, and quick icon buttons for manual Sync, Settings, and Collapse.
  - **Middle Column:** `+ New Contact` action, real-time full-text search across names, phone numbers, addresses, tags, and notes, plus multi-field sorting (`Last Name`, `First Name`, `City`, `Birthday`, `Last Modified`).
  - **Right Column:** Structured contact view/editor showing the assigned folder path and tags directly below the contact name, alongside an automatic per-field **Change History (Audit Log)** showing updates to existing phone numbers, addresses, tags, and notes (first-time entries into empty fields are not logged).
- **Standard Dark Default + Multiple Themes & View Zoom:**
  - Defaults to **Standard Dark** and **100% View Zoom**, with additional themes (**Standard Light**, **Monokai**, **Nord**, **Midnight**, **Solarized Light**) and zoom levels (`80%`–`175%`) in the auto-saving floating Settings window.
- **English Default + Multi-Language UI (i18n):**
  - Entire application, default tags, code, and documentation default to **English**.
  - Switchable in **Settings → Language** (`English` and `Deutsch` included).
- **Offline-First Desktop, Sync (with Proxy & Timeout) & Self-Updates:**
  - Desktop apps store everything locally in a single SQLite file (`node:sqlite`) and launch with a clean startup loading bar.
  - Connect to a Docker or remote Cardium instance in **Settings → Sync** by entering the remote address (e.g. `192.168.2.10:4180`), with optional **Proxy Server** and configurable **Connection Timeout (in minutes)**, and trigger synchronization directly via **Sync**.
  - Built-in **About & Updates** page displaying total contact statistics and direct GitHub Releases update checking/installation.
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
│   ├── frontend/    # React + Vite + Tailwind v4 UI with multi-theme & i18n (EN/DE)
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
1. Open **Settings → Sync** in your Desktop app and enter the Docker server address (for example `192.168.2.10:4180` or `https://cardium.example.com`).
2. Click **Sync Now** (or use the bottom sidebar Sync icon button) to synchronize contacts, folders, and tags.
3. For smartphone CardDAV sync, configure your client with `http://<your-host>:4180/carddav/addressbook/`.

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
