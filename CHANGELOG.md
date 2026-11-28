# Changelog

All notable changes to Cardium Address Book will be documented in this file.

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
