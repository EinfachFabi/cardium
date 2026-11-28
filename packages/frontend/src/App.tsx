import { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  AppSettings,
  Contact,
  ContactAuditEntry,
  ContactInput,
  ContactSortField,
  SortDirection,
  Tag,
} from '@cardium/shared';
import { api } from './api';
import { ContactDetailPane } from './components/ContactDetailPane';
import { ContactListPane } from './components/ContactListPane';
import { SettingsView } from './components/SettingsView';
import { Sidebar } from './components/Sidebar';
import { useI18n } from './i18n/I18nContext';

export function App() {
  const { setLanguage } = useI18n();

  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [tags, setTags] = useState<Tag[]>([]);
  const [allContacts, setAllContacts] = useState<Contact[]>([]);
  const [filteredContacts, setFilteredContacts] = useState<Contact[]>([]);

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

  // Apply Light / Dark / System theme class to <html>
  useEffect(() => {
    const theme = settings?.theme ?? 'dark';
    const root = document.documentElement;

    const applyTheme = () => {
      const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
      const shouldUseDark = theme === 'dark' || (theme === 'system' && prefersDark);
      root.classList.toggle('dark', shouldUseDark);
    };

    applyTheme();
    if (theme === 'system') {
      const media = window.matchMedia('(prefers-color-scheme: dark)');
      media.addEventListener('change', applyTheme);
      return () => media.removeEventListener('change', applyTheme);
    }
  }, [settings?.theme]);

  const loadTagsAndCounts = useCallback(async () => {
    const [loadedTags, fullList] = await Promise.all([
      api.listTags(),
      api.listContacts(),
    ]);
    setTags(loadedTags);
    setAllContacts(fullList);
  }, []);

  const loadFilteredContacts = useCallback(async () => {
    const list = await api.listContacts({
      search,
      tagUuid: selectedTagUuid ?? undefined,
      sortBy,
      sortDir,
    });
    setFilteredContacts(list);
  }, [search, selectedTagUuid, sortBy, sortDir]);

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

  // Initial bootstrap
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const loadedSettings = await api.getSettings();
        if (!active) return;
        setSettings(loadedSettings);
        setLanguage(loadedSettings.language);
        await loadTagsAndCounts();
      } catch (err) {
        console.error('Failed to bootstrap Cardium:', err);
      }
    })();
    return () => {
      active = false;
    };
  }, [loadTagsAndCounts, setLanguage]);

  useEffect(() => {
    void loadFilteredContacts();
  }, [loadFilteredContacts]);

  useEffect(() => {
    if (paneMode !== 'create') {
      void loadSelectedContact(selectedContactUuid);
    }
  }, [selectedContactUuid, paneMode, loadSelectedContact]);

  // Auto-select first contact when list loads and nothing is selected
  useEffect(() => {
    if (
      paneMode === 'view' &&
      !selectedContactUuid &&
      filteredContacts.length > 0 &&
      !isSettingsOpen
    ) {
      setSelectedContactUuid(filteredContacts[0].uuid);
    }
  }, [filteredContacts, paneMode, selectedContactUuid, isSettingsOpen]);

  const tagCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const c of allContacts) {
      for (const tag of c.tags) {
        counts.set(tag.uuid, (counts.get(tag.uuid) ?? 0) + 1);
      }
    }
    return counts;
  }, [allContacts]);

  const refreshAllData = useCallback(async () => {
    await Promise.all([loadTagsAndCounts(), loadFilteredContacts()]);
    if (selectedContactUuid) {
      await loadSelectedContact(selectedContactUuid);
    }
  }, [loadTagsAndCounts, loadFilteredContacts, loadSelectedContact, selectedContactUuid]);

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
    await Promise.all([loadTagsAndCounts(), loadFilteredContacts()]);
  };

  const handleDeleteContact = async (contact: Contact) => {
    await api.deleteContact(contact.uuid);
    setSelectedContactUuid(null);
    setSelectedContact(null);
    setSelectedHistory([]);
    setPaneMode('view');
    await Promise.all([loadTagsAndCounts(), loadFilteredContacts()]);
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

  return (
    <div className="h-full w-full flex overflow-hidden">
      <Sidebar
        tags={tags}
        selectedTagUuid={selectedTagUuid}
        totalContactsCount={allContacts.length}
        tagCounts={tagCounts}
        isSettingsOpen={isSettingsOpen}
        settings={settings}
        isSyncing={isSyncing}
        onSelectTag={(uuid) => {
          setIsSettingsOpen(false);
          setSelectedTagUuid(uuid);
          if (paneMode === 'create') setPaneMode('view');
        }}
        onNewContact={() => {
          setIsSettingsOpen(false);
          setPaneMode('create');
        }}
        onOpenSettings={() => setIsSettingsOpen(true)}
        onQuickSync={() => void handleTriggerSync()}
      />

      {isSettingsOpen && settings ? (
        <SettingsView
          settings={settings}
          tags={tags}
          isSyncing={isSyncing}
          onClose={() => setIsSettingsOpen(false)}
          onUpdateSettings={handleUpdateSettings}
          onRegenerateServerToken={handleRegenerateToken}
          onTriggerSync={handleTriggerSync}
          onDataChanged={refreshAllData}
        />
      ) : (
        <>
          <ContactListPane
            contacts={filteredContacts}
            selectedUuid={paneMode === 'create' ? null : selectedContactUuid}
            search={search}
            sortBy={sortBy}
            sortDir={sortDir}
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
            tags={tags}
            defaultTagUuid={selectedTagUuid}
            onStartEdit={() => setPaneMode('edit')}
            onCancelEdit={() => {
              if (paneMode === 'create') {
                setPaneMode('view');
              } else {
                setPaneMode('view');
              }
            }}
            onSave={handleSaveContact}
            onDelete={handleDeleteContact}
          />
        </>
      )}
    </div>
  );
}
