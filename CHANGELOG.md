# Changelog

All notable changes to Cardium Address Book will be documented in this file.

## [0.3.0] - 2026-12-01

First-start setup wizard, compact multi-select icons with right-click context menu, smart phone spacing, `@` email validation, and Windows startup reliability fixes.

### Highlights & Changes

- **Guided First-Start Setup Wizard:** Automatically opens a welcome setup dialog on fresh Docker, Linux, and Windows installations to choose language and theme, import contacts (`.vcf`, `.csv`, `.json`), or connect directly to an existing Cardium sync server. Existing populated databases skip onboarding automatically.
- **Compact Multi-Select Icons & Right-Click Context Menu:** Removed the redundant "Select contacts" toggle button and replaced the unfolding bulk bar with compact inline toolbar icons (Move to folder, Add tag, Export `.vcf`, Delete) plus a right-click context menu with the same actions.
- **Smart Phone Number Spacing & `@` Email Validation:** Automatically inserts spaces after country codes (e.g. `+49`) and mobile/area prefixes (e.g. `170`) across mobile, home, and work phone inputs while keeping direct `tel:` links intact; enforces `@` validation on email entry and ignores non-`@` values during CSV/vCard imports.
- **Post-Merge Selection Fix:** Resolved a race condition where clicking a searched contact after merging duplicates could fail to display the contact details pane.
- **Delete Change History:** Added controls to delete individual changelog entries per contact, clear a contact's history, or clear the entire change history in `Settings -> Backup & Restore` (synced via tombstones across instances).
- **Windows Startup Fix:** Bypassed Windows system proxy/WPAD interception on the embedded `127.0.0.1` Electron session, added resilient multi-event window reveal fallbacks, switched static serving to direct `wildcard: true`, and added local API request timeouts so Windows desktop launches cleanly without hanging on the loading screen.
- **Version `v0.3.0`:** Updated application version across the sidebar header, `Settings -> Info & Updates`, Docker image, and desktop packages.

### Docker Image

```bash
docker pull ghcr.io/einfachfabi/cardium:v0.3.0
# or latest:
docker pull ghcr.io/einfachfabi/cardium:latest
```

### Downloads

| Platform | Package | Description |
| -------- | ------- | ----------- |
| Windows (x64) | `Cardium-Address-Book-Setup-0.3.0.exe` | Standard installer (Start Menu & Desktop shortcuts + Uninstaller) |
| Windows (x64) | `Cardium-Address-Book-Portable-0.3.0.exe` | Standalone single-file executable (no installation required) |
| Linux (x86_64) | `Cardium-Address-Book-0.3.0-linux-x86_64.AppImage` | Universal single-file Linux binary (`chmod +x` and run) |
| Linux (x86_64) | `Cardium-Address-Book-0.3.0-linux-x64.tar.gz` | Unpacked Linux archive |

## [0.2.0] - 2026-11-29

Bidirectional live sync across Docker, Windows, and Linux, plus a fix for one-way sync failures caused by clock differences between devices.

### Highlights & Changes

- **Bidirectional Live Sync (Trilium-style):** Local changes (including CardDAV edits from mobile devices) are pushed immediately (debounced) to the configured remote instance, while remote changes are received in real time via long-polling (`/api/sync/wait`). The Web and Desktop UI automatically refreshes live via `/api/events/wait` without manual reloads or interrupting open edits.
- **Immediate Startup, Reconnect & Wake Sync:** Desktop apps (Windows & Linux) and Docker instances now sync immediately on startup, upon network reconnect, and when waking from sleep or unlocking the screen. Pending local changes are flushed cleanly on app quit and container shutdown (`SIGINT`/`SIGTERM`).
- **Clock-Skew-Proof Bidirectional Sync:** Replaced wall-clock `last_sync_at` cursors with per-instance SQLite change revisions (`sync_rev`) and monotonic `updated_at` timestamps so contacts, folders, tags, and deletions created or edited on Windows/Linux always sync reliably back to Docker even when system clocks differ.
- **Docker Sync Env Var:** Added optional `CARDIUM_SYNC_SERVER_URL` environment variable to pre-configure upstream sync on Docker/server deployments.
- **Email Addresses & Contact Avatars:** Added private and work email fields (searchable, audited in change history, and included in vCard/CSV/CardDAV/Sync) as well as optional contact profile photos (auto-cropped and scaled to compact 256×256 JPEG, synced between instances, and embedded as `PHOTO` in vCard 3.0/4.0 and CardDAV).
- **Upcoming Birthdays & `.ics` Calendar Feed:** Added an Upcoming Birthdays view in the sidebar (next 30 days or all birthdays with countdown & turning age) and a read-only `/api/birthdays.ics` iCalendar feed for subscribing in calendar apps.
- **Keyboard Shortcuts, Bulk Actions & Duplicate Merge:** Added keyboard shortcuts (`Ctrl+K`/`Ctrl+F`, `Ctrl+N`, `E`, `Ctrl+Enter`, `↑`/`↓`), multi-select bulk actions (move folder, add tag, export `.vcf`, delete) via checkboxes or `Shift+Click`, and automatic duplicate detection & merge (by name, phone number, or email).
- **Mobile Responsive Web Layout:** Automatically switches to a mobile navigation drawer and list/detail toggle on narrow screens so the Docker web UI works smoothly on smartphones.
- **Version `v0.2.0`:** Updated application version across the sidebar header, `Settings -> Info & Updates`, Docker image, and desktop packages.

### Docker Image

```bash
docker pull ghcr.io/einfachfabi/cardium:v0.2.0
# or latest:
docker pull ghcr.io/einfachfabi/cardium:latest
```

### Downloads

| Platform | Package | Description |
| -------- | ------- | ----------- |
| Windows (x64) | `Cardium-Address-Book-Setup-0.2.0.exe` | Standard installer (Start Menu & Desktop shortcuts + Uninstaller) |
| Windows (x64) | `Cardium-Address-Book-Portable-0.2.0.exe` | Standalone single-file executable (no installation required) |
| Linux (x86_64) | `Cardium-Address-Book-0.2.0-linux-x86_64.AppImage` | Universal single-file Linux binary (`chmod +x` and run) |
| Linux (x86_64) | `Cardium-Address-Book-0.2.0-linux-x64.tar.gz` | Unpacked Linux archive |

## [0.1.0] - 2026-11-28

Initial public release of Cardium Address Book for Windows, Linux, and Docker.

### Highlights & Features

- **Three-Column Address Book:** Collapsible fixed-width sidebar with 2-level nested folders (auto-expanded on startup) and color-coded tags (`Private` and `Work` pre-installed), fast full-text contact search and multi-field sorting in the middle pane, and structured contact details on the right.
- **Folders, Tags & Confirmation Dialogs:** Create, rename, drag-and-drop move, and delete folders and tags with confirmation dialogs; view the full folder path and assigned tags directly beneath each contact's name.
- **Field-Level Change History:** Automatic audit log recording updates to existing phone numbers, email, addresses, birthday, tags, and notes while skipping initial entries into previously empty fields.
- **Themes & Adjustable View Zoom:** Six built-in themes (*Standard Dark*, *Standard Light*, *Monokai*, *Nord*, *Midnight*, *Solarized Light*), `80%`–`175%` view zoom (`100%` baseline), and instant auto-saving settings.
- **Instance-to-Instance Sync & CardDAV:** Synchronize Desktop and Docker instances via `Settings -> Sync` using a remote server address (e.g. `192.168.2.10:4180`), optional HTTP/HTTPS proxy, and configurable connection timeout, plus built-in `/carddav/addressbook/` support for iOS and Android (*DAVx⁵*).
- **Import, Export & Lossless Backups:** vCard (`.vcf` 3.0 & 4.0), Cardium & Google Contacts CSV, complete lossless JSON backup/restore (contacts, folders, tags, and change history), and raw SQLite `.db` snapshots.
- **Desktop Polish & Self-Updater:** Startup loading splash screen, native Windows installer (`Setup.exe` with shortcuts & uninstaller) and single-file `Portable.exe` with embedded multi-size icons, Linux `AppImage` and `tar.gz`, and built-in GitHub release update checks & installation.
- **Multilingual UI:** English (default) and German (`Deutsch`).

### Docker Image

```bash
docker pull ghcr.io/einfachfabi/cardium:v0.1.0
# or latest:
docker pull ghcr.io/einfachfabi/cardium:latest
```

### Downloads

| Platform | Package | Description |
| -------- | ------- | ----------- |
| Windows (x64) | `Cardium-Address-Book-Setup-0.1.0.exe` | Standard installer (Start Menu & Desktop shortcuts + Uninstaller) |
| Windows (x64) | `Cardium-Address-Book-Portable-0.1.0.exe` | Standalone single-file executable (no installation required) |
| Linux (x86_64) | `Cardium-Address-Book-0.1.0-linux-x86_64.AppImage` | Universal single-file Linux binary (`chmod +x` and run) |
| Linux (x86_64) | `Cardium-Address-Book-0.1.0-linux-x64.tar.gz` | Unpacked Linux archive |
