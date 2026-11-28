import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  type AppSettings,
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
import { SettingsModal, type SettingsTab } from './components/SettingsModal';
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
  const [settingsInitialTab, setSettingsInitialTab] = useState<SettingsTab>('appearance');
  const [isSyncing, setIsSyncing] = useState(false);

  const openSettings = (tab: SettingsTab = 'appearance') => {
    setSettingsInitialTab(tab);
    setIsSettingsOpen(true);
  };

  // Apply selected theme (Standard Dark default, plus Standard Light, Nord, Dracula, Solarized, System)
  useEffect(() => {
    const mode = settings?.theme ?? DEFAULT_THEME;
    const root = document.documentElement;

    const applyTheme = () => {
      const resolved: ThemeId =
        mode === 'system'
          ? window.matchMedia('(prefers-color-scheme: dark)').matches
            ? 'standard-dark'
            : 'standard-light'
          : mode;

      root.dataset.theme = resolved;
      root.classList.toggle('dark', THEME_PALETTES[resolved].dark);
      try {
        localStorage.setItem('cardium.theme', mode);
      } catch {
        // ignore
      }
    };

    applyTheme();
    if (mode === 'system') {
      const media = window.matchMedia('(prefers-color-scheme: dark)');
      media.addEventListener('change', applyTheme);
      return () => media.removeEventListener('change', applyTheme);
    }
  }, [settings?.theme]);

  // Apply View Size / Zoom (125% default; native Electron webFrame zoom on Desktop, CSS zoom in Browser)
  useEffect(() => {
    const factor = settings?.zoom_factor ?? DEFAULT_ZOOM_FACTOR;
    if (window.cardiumDesktop?.setZoomFactor) {
      window.cardiumDesktop.setZoomFactor(factor);
      (document.documentElement.style as unknown as { zoom: string }).zoom = '';
    } else {
      (document.documentElement.style as unknown as { zoom: string }).zoom = String(factor);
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

  const handleRegenerateToken = async () => {
    const updated = await api.regenerateServerToken();
    setSettings(updated);
  };

  const handleTriggerSync = async () => {
    setIsSyncing(true);
    try {
      const { settings: nextSettings } = await api.triggerSync();
      setSettings(nextSettings);
      await refreshAllData();
    } catch {
      const refreshed = await api.getSettings().catch(() => null);
      if (refreshed) setSettings(refreshed);
    } finally {
      setIsSyncing(false);
    }
  };

  const handleSidebarSyncClick = () => {
    if (settings?.sync_server_url && settings?.sync_token) {
      void handleTriggerSync();
    } else {
      openSettings('sync');
    }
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
        onOpenSettings={() => openSettings('appearance')}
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
          initialTab={settingsInitialTab}
          settings={settings}
          tags={tags}
          isSyncing={isSyncing}
          onClose={() => setIsSettingsOpen(false)}
          onUpdateSettings={handleUpdateSettings}
          onRegenerateServerToken={handleRegenerateToken}
          onTriggerSync={handleTriggerSync}
          onDataChanged={refreshAllData}
        />
      )}
    </div>
  );
}
