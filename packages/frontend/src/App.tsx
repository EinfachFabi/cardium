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
  findDuplicateGroups,
  type Folder,
  type SortDirection,
  type Tag,
  THEME_PALETTES,
  type ThemeId,
} from '@cardium/shared';
import { api } from './api';
import { ContactDetailPane } from './components/ContactDetailPane';
import { ContactListPane } from './components/ContactListPane';
import { DuplicatesModal } from './components/DuplicatesModal';
import { OnboardingModal } from './components/OnboardingModal';
import { SettingsModal } from './components/SettingsModal';
import { Sidebar } from './components/Sidebar';
import { useI18n } from './i18n/I18nContext';
import { getBirthdayInfo } from './utils/birthdays';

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
  const [isBirthdaysView, setIsBirthdaysView] = useState(false);
  const [birthdaysRange, setBirthdaysRange] = useState<'30d' | 'all'>('30d');
  const [search, setSearch] = useState('');
  const [sortBy, setSortBy] = useState<ContactSortField>('last_name');
  const [sortDir, setSortDir] = useState<SortDirection>('asc');

  const [selectedContactUuid, setSelectedContactUuid] = useState<string | null>(null);
  const [selectedContact, setSelectedContact] = useState<Contact | null>(null);
  const [selectedHistory, setSelectedHistory] = useState<ContactAuditEntry[]>([]);
  const [selectedUuids, setSelectedUuids] = useState<Set<string>>(() => new Set());

  const [paneMode, setPaneMode] = useState<'view' | 'edit' | 'create'>('view');
  const [mobilePane, setMobilePane] = useState<'list' | 'detail'>('list');
  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isDuplicatesOpen, setIsDuplicatesOpen] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [toast, setToast] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const selectedContactUuidRef = useRef<string | null>(null);
  const selectedLoadSeqRef = useRef(0);
  const filteredLoadSeqRef = useRef(0);
  const metadataLoadSeqRef = useRef(0);

  selectedContactUuidRef.current = selectedContactUuid;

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
    const seq = ++metadataLoadSeqRef.current;
    const [loadedFolders, loadedTags, fullList] = await Promise.all([
      api.listFolders(),
      api.listTags(),
      api.listContacts(),
    ]);
    if (seq !== metadataLoadSeqRef.current) return;
    setFolders(loadedFolders);
    setTags(loadedTags);
    setAllContacts(fullList);
  }, []);

  const loadFilteredContacts = useCallback(async () => {
    const seq = ++filteredLoadSeqRef.current;
    const list = await api.listContacts({
      search,
      folderUuid: selectedFolderUuid ?? undefined,
      tagUuid: selectedTagUuid ?? undefined,
      sortBy,
      sortDir,
    });
    if (seq !== filteredLoadSeqRef.current) return;
    setFilteredContacts(list);
  }, [search, selectedFolderUuid, selectedTagUuid, sortBy, sortDir]);

  const loadSelectedContact = useCallback(async (uuid: string | null) => {
    const seq = ++selectedLoadSeqRef.current;
    if (!uuid) {
      setSelectedContact(null);
      setSelectedHistory([]);
      return;
    }
    try {
      const detail = await api.getContact(uuid);
      if (seq !== selectedLoadSeqRef.current) return;
      setSelectedContact(detail.contact);
      setSelectedHistory(detail.history);
    } catch {
      if (seq !== selectedLoadSeqRef.current) return;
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
        window.setTimeout(() => {
          hideBootSplash();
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

  const upcomingBirthdaysCount = useMemo(() => {
    let count = 0;
    for (const c of allContacts) {
      const info = getBirthdayInfo(c.birthday);
      if (info && info.daysUntil <= 30) count++;
    }
    return count;
  }, [allContacts]);

  const duplicatesCount = useMemo(() => findDuplicateGroups(allContacts).length, [allContacts]);

  const displayedContacts = useMemo(() => {
    if (!isBirthdaysView) return filteredContacts;
    const withInfo = filteredContacts
      .map((contact) => ({ contact, info: getBirthdayInfo(contact.birthday) }))
      .filter((item): item is { contact: Contact; info: NonNullable<ReturnType<typeof getBirthdayInfo>> } => {
        if (!item.info) return false;
        return birthdaysRange === 'all' ? true : item.info.daysUntil <= 30;
      });
    withInfo.sort((a, b) => {
      if (a.info.daysUntil !== b.info.daysUntil) return a.info.daysUntil - b.info.daysUntil;
      return a.contact.last_name.localeCompare(b.contact.last_name);
    });
    return withInfo.map((item) => item.contact);
  }, [isBirthdaysView, birthdaysRange, filteredContacts]);

  const icsUrl = useMemo(() => api.getBirthdaysIcsUrl(settings?.server_auth_token), [settings?.server_auth_token]);

  // Clear multi-selection when switching filters
  useEffect(() => {
    setSelectedUuids(new Set());
  }, [selectedFolderUuid, selectedTagUuid, isBirthdaysView]);

  // Prune deleted contacts from multi-selection
  useEffect(() => {
    setSelectedUuids((prev) => {
      if (prev.size === 0) return prev;
      const existing = new Set(allContacts.map((c) => c.uuid));
      let changed = false;
      const next = new Set<string>();
      for (const id of prev) {
        if (existing.has(id)) next.add(id);
        else changed = true;
      }
      return changed ? next : prev;
    });
  }, [allContacts]);

  const activeFilterLabel = useMemo(() => {
    if (isBirthdaysView) return t('birthdays.title');
    if (selectedFolderUuid) {
      return folders.find((f) => f.uuid === selectedFolderUuid)?.name ?? t('sidebar.allContacts');
    }
    if (selectedTagUuid) {
      const tag = tags.find((tg) => tg.uuid === selectedTagUuid);
      return tag ? formatTagName(tag) : t('sidebar.allContacts');
    }
    return t('sidebar.allContacts');
  }, [isBirthdaysView, selectedFolderUuid, selectedTagUuid, folders, tags, t, formatTagName]);

  const refreshAllData = useCallback(
    async (overrideSelectedUuid?: string | null) => {
      const targetUuid =
        overrideSelectedUuid !== undefined ? overrideSelectedUuid : selectedContactUuidRef.current;
      await Promise.all([loadMetadataAndCounts(), loadFilteredContacts()]);
      if (targetUuid) {
        await loadSelectedContact(targetUuid);
      }
    },
    [loadMetadataAndCounts, loadFilteredContacts, loadSelectedContact],
  );

  // Live updates: refresh when data changes locally, through sync or from other clients (web, CardDAV)
  const liveRefreshRef = useRef<(dataChanged: boolean) => Promise<void>>(async () => undefined);
  liveRefreshRef.current = async (dataChanged: boolean) => {
    const next = await api.getSettings().catch(() => null);
    if (next) {
      // Only merge sync status and setup flags so open settings forms are never overwritten
      setSettings((prev) =>
        prev
          ? {
              ...prev,
              setup_completed: next.setup_completed,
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
    const activeUuid = selectedContactUuidRef.current;
    if (paneMode === 'view' && activeUuid) {
      await loadSelectedContact(activeUuid);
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

  // Global keyboard shortcuts (Ctrl+K / Ctrl+F search, Ctrl+N new, E edit, ↑/↓ navigate list)
  const isOnboardingOpen = Boolean(settings && !settings.setup_completed);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (isSettingsOpen || isDuplicatesOpen || isOnboardingOpen) return;

      const key = e.key.toLowerCase();
      const target = e.target as HTMLElement | null;
      const tagName = target?.tagName ?? '';
      const isEditable =
        tagName === 'INPUT' ||
        tagName === 'TEXTAREA' ||
        tagName === 'SELECT' ||
        Boolean(target?.isContentEditable);

      if ((e.ctrlKey || e.metaKey) && (key === 'k' || key === 'f')) {
        e.preventDefault();
        setMobilePane('list');
        window.setTimeout(() => {
          searchInputRef.current?.focus();
          searchInputRef.current?.select();
        }, 0);
        return;
      }

      if ((e.ctrlKey || e.metaKey) && key === 'n') {
        e.preventDefault();
        setPaneMode('create');
        setMobilePane('detail');
        return;
      }

      if (!e.ctrlKey && !e.metaKey && !e.altKey && key === 'e') {
        if (!isEditable && paneMode === 'view' && selectedContact) {
          e.preventDefault();
          setPaneMode('edit');
          setMobilePane('detail');
        }
        return;
      }

      if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const isSearchInput = target === searchInputRef.current;
        if (paneMode !== 'view' || (isEditable && !isSearchInput) || displayedContacts.length === 0) {
          return;
        }
        e.preventDefault();
        const currentIdx = displayedContacts.findIndex((c) => c.uuid === selectedContactUuid);
        let nextIdx: number;
        if (e.key === 'ArrowDown') {
          nextIdx = currentIdx < 0 ? 0 : Math.min(displayedContacts.length - 1, currentIdx + 1);
        } else {
          nextIdx = currentIdx <= 0 ? 0 : currentIdx - 1;
        }
        const nextContact = displayedContacts[nextIdx];
        if (nextContact) {
          setSelectedContactUuid(nextContact.uuid);
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isSettingsOpen, isDuplicatesOpen, isOnboardingOpen, paneMode, selectedContact, displayedContacts, selectedContactUuid]);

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
    setMobilePane('list');
    await Promise.all([loadMetadataAndCounts(), loadFilteredContacts()]);
  };

  const handleDeleteHistoryEntry = async (contactUuid: string, entryUuid: string) => {
    try {
      const { history } = await api.deleteContactHistoryEntry(contactUuid, entryUuid);
      if (selectedContactUuidRef.current === contactUuid) {
        setSelectedHistory(history);
      }
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : String(err));
    }
  };

  const handleClearContactHistory = async (contactUuid: string) => {
    try {
      await api.clearContactHistory(contactUuid);
      if (selectedContactUuidRef.current === contactUuid) {
        setSelectedHistory([]);
      }
      showToast('success', t('history.clearedToast'));
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : String(err));
    }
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

  const handleBulkMoveFolder = async (uuids: string[], folderUuid: string | null) => {
    try {
      const { affected } = await api.bulkAction({
        action: 'move_folder',
        contact_uuids: uuids,
        folder_uuid: folderUuid,
      });
      setSelectedUuids(new Set());
      await refreshAllData();
      showToast('success', t('bulk.doneMoved', { count: affected }));
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : String(err));
    }
  };

  const handleBulkAddTag = async (uuids: string[], tagUuid: string) => {
    try {
      const { affected } = await api.bulkAction({
        action: 'add_tag',
        contact_uuids: uuids,
        tag_uuid: tagUuid,
      });
      setSelectedUuids(new Set());
      await refreshAllData();
      showToast('success', t('bulk.doneTagged', { count: affected }));
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : String(err));
    }
  };

  const handleBulkExportVcard = async (uuids: string[]) => {
    try {
      const vcfText = await api.exportSelectedVcard(uuids, '3.0');
      const blob = new Blob([vcfText], { type: 'text/vcard;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'cardium-selected-contacts.vcf';
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : String(err));
    }
  };

  const handleBulkDelete = async (uuids: string[]) => {
    try {
      const { affected } = await api.bulkAction({ action: 'delete', contact_uuids: uuids });
      if (selectedContactUuid && uuids.includes(selectedContactUuid)) {
        setSelectedContactUuid(null);
        setSelectedContact(null);
        setSelectedHistory([]);
      }
      setSelectedUuids(new Set());
      await refreshAllData();
      showToast('success', t('bulk.doneDeleted', { count: affected }));
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : String(err));
    }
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
        isBirthdaysSelected={isBirthdaysView}
        totalContactsCount={allContacts.length}
        upcomingBirthdaysCount={upcomingBirthdaysCount}
        duplicatesCount={duplicatesCount}
        folderCounts={folderCounts}
        tagCounts={tagCounts}
        isSettingsOpen={isSettingsOpen}
        settings={settings}
        isSyncing={isSyncing}
        mobileOpen={isMobileSidebarOpen}
        onCloseMobile={() => setIsMobileSidebarOpen(false)}
        onSelectAll={() => {
          setIsBirthdaysView(false);
          setSelectedFolderUuid(null);
          setSelectedTagUuid(null);
          setMobilePane('list');
          setIsMobileSidebarOpen(false);
          if (paneMode === 'create') setPaneMode('view');
        }}
        onSelectBirthdays={() => {
          setIsBirthdaysView(true);
          setSelectedFolderUuid(null);
          setSelectedTagUuid(null);
          setMobilePane('list');
          setIsMobileSidebarOpen(false);
          if (paneMode === 'create') setPaneMode('view');
        }}
        onSelectFolder={(uuid) => {
          setIsBirthdaysView(false);
          setSelectedFolderUuid(uuid);
          setSelectedTagUuid(null);
          setMobilePane('list');
          setIsMobileSidebarOpen(false);
          if (paneMode === 'create') setPaneMode('view');
        }}
        onSelectTag={(uuid) => {
          setIsBirthdaysView(false);
          setSelectedTagUuid(uuid);
          setSelectedFolderUuid(null);
          setMobilePane('list');
          setIsMobileSidebarOpen(false);
          if (paneMode === 'create') setPaneMode('view');
        }}
        onOpenDuplicates={() => {
          setIsMobileSidebarOpen(false);
          setIsDuplicatesOpen(true);
        }}
        onCreateFolder={handleCreateFolder}
        onRenameFolder={handleRenameFolder}
        onMoveFolder={handleMoveFolder}
        onDeleteFolder={handleDeleteFolder}
        onMoveContactToFolder={handleMoveContactToFolder}
        onMoveContactsToFolder={handleBulkMoveFolder}
        onOpenSettings={() => {
          setIsMobileSidebarOpen(false);
          setIsSettingsOpen(true);
        }}
        onSyncClick={handleSidebarSyncClick}
      />

      <ContactListPane
        contacts={displayedContacts}
        folders={folders}
        tags={tags}
        selectedUuid={paneMode === 'create' ? null : selectedContactUuid}
        selectedUuids={selectedUuids}
        activeFilterLabel={activeFilterLabel}
        isBirthdaysView={isBirthdaysView}
        birthdaysRange={birthdaysRange}
        icsUrl={icsUrl}
        search={search}
        sortBy={sortBy}
        sortDir={sortDir}
        searchInputRef={searchInputRef}
        hiddenOnMobile={mobilePane !== 'list'}
        onOpenMobileMenu={() => setIsMobileSidebarOpen(true)}
        onNewContact={() => {
          setPaneMode('create');
          setMobilePane('detail');
        }}
        onSearchChange={setSearch}
        onSortByChange={setSortBy}
        onSortDirToggle={() => setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))}
        onBirthdaysRangeChange={setBirthdaysRange}
        onSelectContact={(uuid) => {
          selectedContactUuidRef.current = uuid;
          setSelectedContactUuid(uuid);
          setPaneMode('view');
          setMobilePane('detail');
          if (uuid === selectedContactUuid && (!selectedContact || selectedContact.uuid !== uuid)) {
            void loadSelectedContact(uuid);
          }
        }}
        onSelectedUuidsChange={setSelectedUuids}
        onBulkMoveFolder={handleBulkMoveFolder}
        onBulkAddTag={handleBulkAddTag}
        onBulkExportVcard={handleBulkExportVcard}
        onBulkDelete={handleBulkDelete}
      />

      <ContactDetailPane
        mode={paneMode}
        contact={selectedContact}
        history={selectedHistory}
        folders={folders}
        tags={tags}
        defaultFolderUuid={selectedFolderUuid}
        defaultTagUuid={selectedTagUuid}
        hiddenOnMobile={mobilePane !== 'detail'}
        onMobileBack={() => {
          if (paneMode === 'create') setPaneMode('view');
          setMobilePane('list');
        }}
        onStartEdit={() => setPaneMode('edit')}
        onCancelEdit={() => {
          if (paneMode === 'create' && !selectedContactUuid) {
            setMobilePane('list');
          }
          setPaneMode('view');
        }}
        onSave={handleSaveContact}
        onDelete={handleDeleteContact}
        onDeleteHistoryEntry={handleDeleteHistoryEntry}
        onClearContactHistory={handleClearContactHistory}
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
          onOpenDuplicates={() => setIsDuplicatesOpen(true)}
        />
      )}

      {isDuplicatesOpen && (
        <DuplicatesModal
          folders={folders}
          tags={tags}
          onClose={() => setIsDuplicatesOpen(false)}
          onMerged={async (count, primaryUuid) => {
            selectedContactUuidRef.current = primaryUuid;
            setSelectedContactUuid(primaryUuid);
            setSelectedUuids(new Set());
            setPaneMode('view');
            await refreshAllData(primaryUuid);
            showToast('success', t('duplicates.mergedToast', { count }));
          }}
        />
      )}

      {isOnboardingOpen && settings && (
        <OnboardingModal
          settings={settings}
          isSyncing={isSyncing}
          onUpdateSettings={handleUpdateSettings}
          onTriggerSync={handleTriggerSync}
          onDataChanged={() => refreshAllData()}
          onComplete={async () => {
            await handleUpdateSettings({ setup_completed: true });
            await refreshAllData();
          }}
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
