import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  type AppSettings,
  BASE_RENDER_SCALE,
  type ChangeWaitResponse,
  type Contact,
  type ContactAuditEntry,
  type ContactInput,
  type ContactSortField,
  DEFAULT_THEME,
  DEFAULT_ZOOM_FACTOR,
  type Folder,
  type SortDirection,
  type Tag,
  THEME_PALETTES,
  type ThemeId,
} from '@cardium/shared';
import { api } from './api';
import { ContactDetailPane } from './components/ContactDetailPane';
import { ContactListPane } from './components/ContactListPane';
import { SettingsModal } from './components/SettingsModal';
import { Sidebar } from './components/Sidebar';
import { useI18n } from './i18n/I18nContext';

function hideBootSplash(): void {
  const el = document.getElementById('boot-splash');
  if (!el) return;
  el.classList.add('boot-splash-hide');
  setTimeout(() => el.remove(), 250);
}

export function App() {
  const { setLanguage, t, formatTagName } = useI18n();

  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [folders, setFolders] = useState<Folder[]>([]);
  const [tags, setTags] = useState<Tag[]>([]);
  const [allContacts, setAllContacts] = useState<Contact[]>([]);
  const [filteredContacts, setFilteredContacts] = useState<Contact[]>([]);

  const [selectedFolderUuid, setSelectedFolderUuid] = useState<string | null>(null);
  const [selectedTagUuid, setSelectedTagUuid] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [sortBy, setSortBy] = useState<ContactSortField>('last_name');
  const [sortDir, setSortDir] = useState<SortDirection>('asc');

  const [selectedContactUuid, setSelectedContactUuid] = useState<string | null>(null);
  const [selectedContact, setSelectedContact] = useState<Contact | null>(null);
  const [selectedHistory, setSelectedHistory] = useState<ContactAuditEntry[]>([]);

  const [paneMode, setPaneMode] = useState<'view' | 'edit' | 'create'>('view');
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [toast, setToast] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const showToast = useCallback((type: 'success' | 'error', text: string) => {
    setToast({ type, text });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 3500);
    return () => window.clearTimeout(timer);
  }, [toast]);

  // Apply selected theme
  useEffect(() => {
    const resolved: ThemeId = settings?.theme ?? DEFAULT_THEME;
    const root = document.documentElement;
    root.dataset.theme = resolved;
    root.classList.toggle('dark', THEME_PALETTES[resolved]?.dark ?? true);
    try {
      localStorage.setItem('cardium.theme', resolved);
    } catch {
      // ignore
    }
  }, [settings?.theme]);

  // Apply View Size / Zoom (100% in Settings renders at 110% via BASE_RENDER_SCALE)
  useEffect(() => {
    const factor = settings?.zoom_factor ?? DEFAULT_ZOOM_FACTOR;
    const effectiveScale = Math.round(factor * BASE_RENDER_SCALE * 1000) / 1000;
    if (window.cardiumDesktop?.setZoomFactor) {
      window.cardiumDesktop.setZoomFactor(effectiveScale);
      (document.documentElement.style as unknown as { zoom: string }).zoom = '';
    } else {
      (document.documentElement.style as unknown as { zoom: string }).zoom = String(effectiveScale);
    }
  }, [settings?.zoom_factor]);

  const loadMetadataAndCounts = useCallback(async () => {
    const [loadedFolders, loadedTags, fullList] = await Promise.all([
      api.listFolders(),
      api.listTags(),
      api.listContacts(),
    ]);
    setFolders(loadedFolders);
    setTags(loadedTags);
    setAllContacts(fullList);
  }, []);

  const loadFilteredContacts = useCallback(async () => {
    const list = await api.listContacts({
      search,
      folderUuid: selectedFolderUuid ?? undefined,
      tagUuid: selectedTagUuid ?? undefined,
      sortBy,
      sortDir,
    });
    setFilteredContacts(list);
  }, [search, selectedFolderUuid, selectedTagUuid, sortBy, sortDir]);

  const loadSelectedContact = useCallback(async (uuid: string | null) => {
    if (!uuid) {
      setSelectedContact(null);
      setSelectedHistory([]);
      return;
    }
    try {
      const detail = await api.getContact(uuid);
      setSelectedContact(detail.contact);
      setSelectedHistory(detail.history);
    } catch {
      setSelectedContact(null);
      setSelectedHistory([]);
      setSelectedContactUuid((prev) => (prev === uuid ? null : prev));
    }
  }, []);

  // Initial bootstrap + dismiss boot splash smoothly
  useEffect(() => {
    let active = true;
    const startedAt = Date.now();
    (async () => {
      try {
        const loadedSettings = await api.getSettings();
        if (!active) return;
        setSettings(loadedSettings);
        setLanguage(loadedSettings.language);
        await loadMetadataAndCounts();
      } catch (err) {
        console.error('Failed to bootstrap Cardium:', err);
      } finally {
        const elapsed = Date.now() - startedAt;
        const remaining = Math.max(0, 260 - elapsed);
        setTimeout(() => {
          if (active) hideBootSplash();
        }, remaining);
      }
    })();
    return () => {
      active = false;
    };
  }, [loadMetadataAndCounts, setLanguage]);

  useEffect(() => {
    void loadFilteredContacts();
  }, [loadFilteredContacts]);

  useEffect(() => {
    if (paneMode !== 'create') {
      void loadSelectedContact(selectedContactUuid);
    }
  }, [selectedContactUuid, paneMode, loadSelectedContact]);

  useEffect(() => {
    if (paneMode === 'view' && !selectedContactUuid && filteredContacts.length > 0) {
      setSelectedContactUuid(filteredContacts[0].uuid);
    }
  }, [filteredContacts, paneMode, selectedContactUuid]);

  const tagCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const c of allContacts) {
      for (const tag of c.tags) {
        counts.set(tag.uuid, (counts.get(tag.uuid) ?? 0) + 1);
      }
    }
    return counts;
  }, [allContacts]);

  const folderCounts = useMemo(() => {
    const direct = new Map<string, number>();
    for (const c of allContacts) {
      if (c.folder_uuid) {
        direct.set(c.folder_uuid, (direct.get(c.folder_uuid) ?? 0) + 1);
      }
    }
    const children = new Map<string, string[]>();
    for (const f of folders) {
      if (f.parent_uuid) {
        const list = children.get(f.parent_uuid) ?? [];
        list.push(f.uuid);
        children.set(f.parent_uuid, list);
      }
    }
    const memo = new Map<string, number>();
    const compute = (uuid: string, visited = new Set<string>()): number => {
      if (memo.has(uuid)) return memo.get(uuid)!;
      if (visited.has(uuid)) return 0;
      visited.add(uuid);
      let total = direct.get(uuid) ?? 0;
      for (const childUuid of children.get(uuid) ?? []) {
        total += compute(childUuid, visited);
      }
      memo.set(uuid, total);
      return total;
    };
    for (const f of folders) compute(f.uuid);
    return memo;
  }, [allContacts, folders]);

  const activeFilterLabel = useMemo(() => {
    if (selectedFolderUuid) {
      return folders.find((f) => f.uuid === selectedFolderUuid)?.name ?? t('sidebar.allContacts');
    }
    if (selectedTagUuid) {
      const tag = tags.find((tg) => tg.uuid === selectedTagUuid);
      return tag ? formatTagName(tag) : t('sidebar.allContacts');
    }
    return t('sidebar.allContacts');
  }, [selectedFolderUuid, selectedTagUuid, folders, tags, t, formatTagName]);

  const refreshAllData = useCallback(async () => {
    await Promise.all([loadMetadataAndCounts(), loadFilteredContacts()]);
    if (selectedContactUuid) {
      await loadSelectedContact(selectedContactUuid);
    }
  }, [loadMetadataAndCounts, loadFilteredContacts, loadSelectedContact, selectedContactUuid]);

  // Live updates: refresh when data changes locally, through sync or from other clients (web, CardDAV)
  const liveRefreshRef = useRef<(dataChanged: boolean) => Promise<void>>(async () => undefined);
  liveRefreshRef.current = async (dataChanged: boolean) => {
    const next = await api.getSettings().catch(() => null);
    if (next) {
      // Only merge sync status fields so open settings forms are never overwritten
      setSettings((prev) =>
        prev
          ? {
              ...prev,
              last_sync_at: next.last_sync_at,
              last_sync_status: next.last_sync_status,
              last_sync_error: next.last_sync_error,
            }
          : next,
      );
    }
    if (!dataChanged) return;
    await Promise.all([loadMetadataAndCounts(), loadFilteredContacts()]);
    // Never replace a contact that is currently being edited or created
    if (paneMode === 'view' && selectedContactUuid) {
      await loadSelectedContact(selectedContactUuid);
    }
  };

  useEffect(() => {
    const controller = new AbortController();
    let wakeSleep: (() => void) | null = null;
    const sleep = (ms: number) =>
      new Promise<void>((resolve) => {
        const done = () => {
          window.clearTimeout(timer);
          if (wakeSleep === done) wakeSleep = null;
          resolve();
        };
        const timer = window.setTimeout(done, ms);
        wakeSleep = done;
      });

    const handleResume = () => {
      if (document.visibilityState === 'hidden') return;
      wakeSleep?.();
    };
    document.addEventListener('visibilitychange', handleResume);
    window.addEventListener('online', handleResume);

    void (async () => {
      let cursor: ChangeWaitResponse | null = null;
      let failures = 0;
      while (!controller.signal.aborted) {
        try {
          const res = await api.waitForChanges(cursor, controller.signal);
          const reconnected = failures > 0;
          failures = 0;
          if (cursor) {
            const dataChanged = reconnected || res.rev !== cursor.rev;
            const stateChanged = res.version !== cursor.version;
            cursor = res;
            if (dataChanged || stateChanged) {
              await liveRefreshRef.current(dataChanged).catch(() => undefined);
            }
          } else {
            cursor = res;
            await liveRefreshRef.current(true).catch(() => undefined);
          }
        } catch {
          if (controller.signal.aborted) break;
          failures++;
          await sleep(Math.min(15_000, 1_000 * 2 ** Math.min(failures, 4)));
        }
      }
    })();

    return () => {
      document.removeEventListener('visibilitychange', handleResume);
      window.removeEventListener('online', handleResume);
      wakeSleep?.();
      controller.abort();
    };
  }, []);

  const handleSaveContact = async (input: ContactInput) => {
    if (paneMode === 'create') {
      const { contact, history } = await api.createContact(input);
      setSelectedContactUuid(contact.uuid);
      setSelectedContact(contact);
      setSelectedHistory(history);
      setPaneMode('view');
    } else if (selectedContactUuid) {
      const { contact, history } = await api.updateContact(selectedContactUuid, input);
      setSelectedContact(contact);
      setSelectedHistory(history);
      setPaneMode('view');
    }
    await Promise.all([loadMetadataAndCounts(), loadFilteredContacts()]);
  };

  const handleDeleteContact = async (contact: Contact) => {
    await api.deleteContact(contact.uuid);
    setSelectedContactUuid(null);
    setSelectedContact(null);
    setSelectedHistory([]);
    setPaneMode('view');
    await Promise.all([loadMetadataAndCounts(), loadFilteredContacts()]);
  };

  const handleCreateFolder = async (name: string, parentUuid: string | null) => {
    await api.createFolder(name, parentUuid);
    await loadMetadataAndCounts();
  };

  const handleRenameFolder = async (uuid: string, name: string) => {
    await api.updateFolder(uuid, { name });
    await loadMetadataAndCounts();
  };

  const handleMoveFolder = async (uuid: string, parentUuid: string | null) => {
    await api.updateFolder(uuid, { parent_uuid: parentUuid });
    await refreshAllData();
  };

  const handleDeleteFolder = async (uuid: string) => {
    await api.deleteFolder(uuid);
    if (selectedFolderUuid === uuid) setSelectedFolderUuid(null);
    await refreshAllData();
  };

  const handleMoveContactToFolder = async (contactUuid: string, folderUuid: string | null) => {
    await api.moveContactToFolder(contactUuid, folderUuid);
    await refreshAllData();
  };

  const handleUpdateSettings = async (patch: Partial<AppSettings>) => {
    const updated = await api.updateSettings(patch);
    setSettings(updated);
  };

  const handleTriggerSync = async () => {
    setIsSyncing(true);
    try {
      const { result, settings: nextSettings } = await api.triggerSync();
      setSettings(nextSettings);
      await refreshAllData();
      showToast(
        'success',
        t('syncToast.success', {
          pulled: result.pulled.contacts,
          pushed: result.pushed.contacts,
        }),
      );
    } catch (err) {
      const refreshed = await api.getSettings().catch(() => null);
      if (refreshed) setSettings(refreshed);
      showToast('error', err instanceof Error ? err.message : String(err));
    } finally {
      setIsSyncing(false);
    }
  };

  // Bottom sidebar Sync button ONLY triggers sync — never opens Settings
  const handleSidebarSyncClick = () => {
    if (!settings?.sync_server_url?.trim()) {
      showToast('error', t('syncToast.noServer'));
      return;
    }
    void handleTriggerSync();
  };

  return (
    <div className="h-full w-full flex overflow-hidden">
      <Sidebar
        folders={folders}
        tags={tags}
        selectedFolderUuid={selectedFolderUuid}
        selectedTagUuid={selectedTagUuid}
        totalContactsCount={allContacts.length}
        folderCounts={folderCounts}
        tagCounts={tagCounts}
        isSettingsOpen={isSettingsOpen}
        settings={settings}
        isSyncing={isSyncing}
        onSelectAll={() => {
          setSelectedFolderUuid(null);
          setSelectedTagUuid(null);
          if (paneMode === 'create') setPaneMode('view');
        }}
        onSelectFolder={(uuid) => {
          setSelectedFolderUuid(uuid);
          setSelectedTagUuid(null);
          if (paneMode === 'create') setPaneMode('view');
        }}
        onSelectTag={(uuid) => {
          setSelectedTagUuid(uuid);
          setSelectedFolderUuid(null);
          if (paneMode === 'create') setPaneMode('view');
        }}
        onCreateFolder={handleCreateFolder}
        onRenameFolder={handleRenameFolder}
        onMoveFolder={handleMoveFolder}
        onDeleteFolder={handleDeleteFolder}
        onMoveContactToFolder={handleMoveContactToFolder}
        onOpenSettings={() => setIsSettingsOpen(true)}
        onSyncClick={handleSidebarSyncClick}
      />

      <ContactListPane
        contacts={filteredContacts}
        selectedUuid={paneMode === 'create' ? null : selectedContactUuid}
        activeFilterLabel={activeFilterLabel}
        search={search}
        sortBy={sortBy}
        sortDir={sortDir}
        onNewContact={() => setPaneMode('create')}
        onSearchChange={setSearch}
        onSortByChange={setSortBy}
        onSortDirToggle={() => setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))}
        onSelectContact={(uuid) => {
          setSelectedContactUuid(uuid);
          setPaneMode('view');
        }}
      />

      <ContactDetailPane
        mode={paneMode}
        contact={selectedContact}
        history={selectedHistory}
        folders={folders}
        tags={tags}
        defaultFolderUuid={selectedFolderUuid}
        defaultTagUuid={selectedTagUuid}
        onStartEdit={() => setPaneMode('edit')}
        onCancelEdit={() => setPaneMode('view')}
        onSave={handleSaveContact}
        onDelete={handleDeleteContact}
      />

      {isSettingsOpen && settings && (
        <SettingsModal
          settings={settings}
          tags={tags}
          isSyncing={isSyncing}
          onClose={() => setIsSettingsOpen(false)}
          onUpdateSettings={handleUpdateSettings}
          onTriggerSync={handleTriggerSync}
          onDataChanged={refreshAllData}
        />
      )}

      {toast && (
        <div
          className="fixed bottom-4 right-4 z-[70] max-w-sm rounded-xl border px-4 py-2.5 text-xs font-semibold shadow-xl animate-modal-in"
          style={{
            backgroundColor: 'var(--bg-panel)',
            borderColor: toast.type === 'error' ? 'var(--danger)' : 'var(--success)',
            color: toast.type === 'error' ? 'var(--danger)' : 'var(--success)',
          }}
        >
          {toast.text}
        </div>
      )}
    </div>
  );
}
