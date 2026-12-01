import { type ChangeEvent, type FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookUser,
  Calendar,
  Check,
  CheckCircle2,
  Cloud,
  Copy,
  CopyCheck,
  Database,
  Download,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  Globe,
  History,
  Info,
  LoaderCircle,
  Palette,
  Plus,
  RefreshCw,
  Tag as TagIcon,
  Terminal,
  Trash2,
  Upload,
  X,
  ZoomIn,
} from 'lucide-react';
import {
  APP_VERSION,
  type AppSettings,
  DEFAULT_UPDATE_REPO,
  DEFAULT_ZOOM_FACTOR,
  type LanguageCode,
  SUPPORTED_LANGUAGES,
  type SystemInfo,
  type Tag,
  THEME_IDS,
  THEME_PALETTES,
  type ThemeMode,
  type UpdateCheckResult,
  ZOOM_LEVELS,
} from '@cardium/shared';
import { api } from '../api';
import type { DesktopUpdateProgress } from '../desktopBridge';
import { useI18n } from '../i18n/I18nContext';
import { ConfirmDialog } from './ConfirmDialog';

export type SettingsTab = 'appearance' | 'language' | 'sync' | 'importExport' | 'backup' | 'tags' | 'about';

interface SettingsModalProps {
  initialTab?: SettingsTab;
  settings: AppSettings;
  tags: Tag[];
  isSyncing: boolean;
  onClose: () => void;
  onUpdateSettings: (patch: Partial<AppSettings>) => Promise<void>;
  onTriggerSync: () => Promise<void>;
  onDataChanged: () => Promise<void>;
  onOpenDuplicates?: () => void;
}

const TAG_COLOR_PRESETS = ['#3b82f6', '#f59e0b', '#10b981', '#ef4444', '#8b5cf6', '#ec4899', '#06b6d4', '#64748b'];

export function SettingsModal({
  initialTab = 'appearance',
  settings,
  tags,
  isSyncing,
  onClose,
  onUpdateSettings,
  onTriggerSync,
  onDataChanged,
  onOpenDuplicates,
}: SettingsModalProps) {
  const { t, language, setLanguage, formatTagName } = useI18n();
  const [activeTab, setActiveTab] = useState<SettingsTab>(initialTab);
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  // Sync form state (auto-saved on every change)
  const [syncServerUrl, setSyncServerUrl] = useState(settings.sync_server_url);
  const [syncProxyUrl, setSyncProxyUrl] = useState(settings.sync_proxy_url);
  const [syncTimeoutMinutes, setSyncTimeoutMinutes] = useState(String(settings.sync_timeout_minutes));
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Tag management state
  const [newTagName, setNewTagName] = useState('');
  const [newTagColor, setNewTagColor] = useState(TAG_COLOR_PRESETS[2]);
  const [editingTagUuid, setEditingTagUuid] = useState<string | null>(null);
  const [editingTagName, setEditingTagName] = useState('');
  const [editingTagColor, setEditingTagColor] = useState('#5b8def');
  const [pendingDeleteTag, setPendingDeleteTag] = useState<Tag | null>(null);
  const [showClearAllHistoryConfirm, setShowClearAllHistoryConfirm] = useState(false);

  // Info & Updates state
  const [systemInfo, setSystemInfo] = useState<SystemInfo | null>(null);
  const [isCheckingUpdate, setIsCheckingUpdate] = useState(false);
  const [updateResult, setUpdateResult] = useState<UpdateCheckResult | null>(null);
  const [updateProgress, setUpdateProgress] = useState<DesktopUpdateProgress | null>(null);
  const [updateError, setUpdateError] = useState<string | null>(null);

  const vcardInputRef = useRef<HTMLInputElement | null>(null);
  const csvInputRef = useRef<HTMLInputElement | null>(null);
  const jsonInputRef = useRef<HTMLInputElement | null>(null);
  const syncDirtyRef = useRef(false);

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);

  const parsedTimeout = useCallback((raw: string) => {
    const n = Number.parseFloat(raw);
    return Number.isFinite(n) && n >= 0.1 && n <= 120 ? n : 2;
  }, []);

  const persistSyncFields = useCallback(async () => {
    syncDirtyRef.current = false;
    try {
      await onUpdateSettings({
        sync_enabled: Boolean(syncServerUrl.trim()),
        sync_server_url: syncServerUrl.trim(),
        sync_proxy_url: syncProxyUrl.trim(),
        sync_timeout_minutes: parsedTimeout(syncTimeoutMinutes),
      });
    } catch (err) {
      setBanner({ type: 'error', message: err instanceof Error ? err.message : String(err) });
    }
  }, [onUpdateSettings, parsedTimeout, syncProxyUrl, syncServerUrl, syncTimeoutMinutes]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !pendingDeleteTag && !showClearAllHistoryConfirm) {
        if (syncDirtyRef.current) void persistSyncFields();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose, pendingDeleteTag, showClearAllHistoryConfirm, persistSyncFields]);

  // Debounced auto-save whenever any sync field changes
  useEffect(() => {
    if (!syncDirtyRef.current) return;
    const timer = window.setTimeout(() => {
      void persistSyncFields();
    }, 350);
    return () => window.clearTimeout(timer);
  }, [syncServerUrl, syncProxyUrl, syncTimeoutMinutes, persistSyncFields]);

  // Load System Info & automatically check latest release when opening the Info tab
  useEffect(() => {
    if (activeTab !== 'about') return;
    let active = true;
    api
      .getSystemInfo()
      .then((info) => {
        if (active) setSystemInfo(info);
      })
      .catch(() => {});

    if (!updateResult && !isCheckingUpdate) {
      setIsCheckingUpdate(true);
      api
        .checkForUpdates()
        .then((res) => {
          if (active) setUpdateResult(res);
        })
        .catch(() => {})
        .finally(() => {
          if (active) setIsCheckingUpdate(false);
        });
    }
    return () => {
      active = false;
    };
  }, [activeTab]);

  useEffect(() => {
    const unsub = window.cardiumDesktop?.onUpdateProgress?.((info) => setUpdateProgress(info));
    return () => {
      unsub?.();
    };
  }, []);

  const showBanner = (type: 'success' | 'error', message: string) => setBanner({ type, message });

  const copyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleLanguageChange = async (lang: LanguageCode) => {
    setLanguage(lang);
    try {
      await onUpdateSettings({ language: lang });
    } catch (err) {
      showBanner('error', err instanceof Error ? err.message : String(err));
    }
  };

  const handleThemeChange = async (theme: ThemeMode) => {
    try {
      await onUpdateSettings({ theme });
    } catch (err) {
      showBanner('error', err instanceof Error ? err.message : String(err));
    }
  };

  const handleZoomChange = async (zoom: number) => {
    try {
      await onUpdateSettings({ zoom_factor: zoom });
    } catch (err) {
      showBanner('error', err instanceof Error ? err.message : String(err));
    }
  };

  const handleSyncNowClick = async () => {
    await persistSyncFields();
    await onTriggerSync();
  };

  const handleFileImport = async (e: ChangeEvent<HTMLInputElement>, kind: 'vcard' | 'csv' | 'json') => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    try {
      const content = await file.text();
      const summary =
        kind === 'vcard'
          ? await api.importVcard(content)
          : kind === 'csv'
            ? await api.importCsv(content)
            : await api.importJson(content);

      await onDataChanged();
      showBanner(
        'success',
        t('settings.importExport.importResult', {
          imported: summary.imported,
          updated: summary.updated,
          tagsCreated: summary.tagsCreated,
          skipped: summary.skipped,
        }),
      );
    } catch (err) {
      showBanner('error', err instanceof Error ? err.message : String(err));
    }
  };

  const handleCreateTag = async (e: FormEvent) => {
    e.preventDefault();
    if (!newTagName.trim()) return;
    try {
      await api.createTag({ name: newTagName.trim(), color: newTagColor });
      setNewTagName('');
      await onDataChanged();
    } catch (err) {
      showBanner('error', err instanceof Error ? err.message : String(err));
    }
  };

  const handleSaveTagEdit = async (uuid: string) => {
    if (!editingTagName.trim()) return;
    try {
      await api.updateTag(uuid, { name: editingTagName.trim(), color: editingTagColor });
      setEditingTagUuid(null);
      await onDataChanged();
    } catch (err) {
      showBanner('error', err instanceof Error ? err.message : String(err));
    }
  };

  const confirmDeleteTag = async (tag: Tag) => {
    try {
      await api.deleteTag(tag.uuid);
      await onDataChanged();
    } catch (err) {
      showBanner('error', err instanceof Error ? err.message : String(err));
    }
  };

  const handleClearAllHistory = async () => {
    try {
      const { deleted } = await api.clearAllHistory();
      await onDataChanged();
      setSystemInfo((prev) => (prev ? { ...prev, history_count: 0 } : prev));
      showBanner('success', t('settings.backup.clearHistoryDone', { count: deleted }));
    } catch (err) {
      showBanner('error', err instanceof Error ? err.message : String(err));
    }
  };

  const handleCheckUpdates = async () => {
    setIsCheckingUpdate(true);
    setUpdateError(null);
    try {
      const res = await api.checkForUpdates();
      setUpdateResult(res);
    } catch (err) {
      setUpdateError(err instanceof Error ? err.message : String(err));
    } finally {
      setIsCheckingUpdate(false);
    }
  };

  const handleInstallDesktopUpdate = async () => {
    if (!updateResult?.assets.length || !window.cardiumDesktop?.installUpdate) return;
    setUpdateError(null);
    setUpdateProgress({ percent: 0, stage: 'downloading' });
    try {
      const res = await window.cardiumDesktop.installUpdate(updateResult.assets);
      if (!res.ok) {
        setUpdateError(res.error ?? 'Update failed.');
        setUpdateProgress(null);
      }
    } catch (err) {
      setUpdateError(err instanceof Error ? err.message : String(err));
      setUpdateProgress(null);
    }
  };

  const repoSlug = systemInfo?.update_repo ?? DEFAULT_UPDATE_REPO;
  const repoUrl = `https://github.com/${repoSlug}`;
  const releasesUrl = updateResult?.release_url ?? `${repoUrl}/releases`;
  const dockerComposeCmd = 'docker compose pull && docker compose up -d';

  const navItems: { id: SettingsTab; Icon: typeof Palette; badge?: boolean }[] = [
    { id: 'appearance', Icon: Palette },
    { id: 'language', Icon: Globe },
    { id: 'sync', Icon: Cloud },
    { id: 'importExport', Icon: FileSpreadsheet },
    { id: 'backup', Icon: Database },
    { id: 'tags', Icon: TagIcon },
    { id: 'about', Icon: Info, badge: Boolean(updateResult?.has_update) },
  ];

  return (
    <>
      <div
        className="fixed inset-0 z-50 flex items-center justify-center p-4 backdrop-blur-xs"
        style={{ backgroundColor: 'var(--modal-backdrop)' }}
        onMouseDown={(e) => {
          if (e.target === e.currentTarget) {
            if (syncDirtyRef.current) void persistSyncFields();
            onClose();
          }
        }}
      >
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="settings-modal-title"
          className="flex h-[48rem] max-h-[92vh] w-full max-w-5xl animate-modal-in flex-col overflow-hidden rounded-2xl border shadow-2xl"
          style={{
            backgroundColor: 'var(--bg-panel)',
            borderColor: 'var(--border-color)',
            color: 'var(--text-primary)',
          }}
        >
          {/* Header */}
          <div
            className="flex shrink-0 items-center justify-between gap-3 border-b px-6 py-4"
            style={{ borderColor: 'var(--border-color)' }}
          >
            <h2 id="settings-modal-title" className="text-lg font-semibold tracking-tight">
              {t('settings.title')}
            </h2>
            <button
              type="button"
              onClick={() => {
                if (syncDirtyRef.current) void persistSyncFields();
                onClose();
              }}
              aria-label={t('settings.close')}
              className="rounded-lg p-1.5 text-white transition-opacity hover:opacity-85 cursor-pointer"
              style={{ backgroundColor: 'var(--danger)' }}
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          {/* Body: Left Category Menu + Right Content Pane */}
          <div className="flex min-h-0 flex-1 flex-col sm:flex-row">
            <nav
              aria-label={t('settings.title')}
              className="flex shrink-0 gap-1.5 overflow-x-auto border-b p-3 sm:w-56 sm:flex-col sm:border-b-0 sm:border-r"
              style={{
                backgroundColor: 'var(--bg-sidebar)',
                borderColor: 'var(--border-color)',
              }}
            >
              {navItems.map(({ id, Icon, badge }) => {
                const active = activeTab === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => {
                      setActiveTab(id);
                      setBanner(null);
                    }}
                    className="flex shrink-0 items-center gap-2.5 rounded-xl px-3.5 py-2.5 text-left text-xs font-semibold transition-colors sm:text-sm cursor-pointer hover:bg-[var(--bg-hover)]"
                    style={{
                      backgroundColor: active ? 'var(--accent-soft)' : undefined,
                      color: active ? 'var(--accent)' : 'var(--text-secondary)',
                    }}
                  >
                    <Icon className="h-4.5 w-4.5 shrink-0" />
                    <span className="truncate">{t(`settings.tabs.${id}`)}</span>
                    {badge && (
                      <span
                        className="ml-auto h-2 w-2 shrink-0 rounded-full"
                        style={{ backgroundColor: 'var(--success)' }}
                        aria-hidden="true"
                      />
                    )}
                  </button>
                );
              })}
            </nav>

            <div className="flex-1 space-y-5 overflow-y-auto p-6">
              {banner && (
                <div
                  className="flex items-center gap-2 rounded-xl px-3.5 py-2.5 text-xs font-medium"
                  style={{
                    backgroundColor: banner.type === 'error' ? 'var(--danger-soft)' : 'var(--success-soft)',
                    color: banner.type === 'error' ? 'var(--danger)' : 'var(--success)',
                  }}
                >
                  {banner.type === 'error' ? (
                    <AlertTriangle className="h-4 w-4 shrink-0" />
                  ) : (
                    <CheckCircle2 className="h-4 w-4 shrink-0" />
                  )}
                  <span className="flex-1">{banner.message}</span>
                  <button
                    type="button"
                    onClick={() => setBanner(null)}
                    className="rounded p-0.5 opacity-75 hover:opacity-100 cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}

              {/* Hidden file inputs */}
              <input
                ref={vcardInputRef}
                type="file"
                accept=".vcf,text/vcard"
                className="hidden"
                onChange={(e) => void handleFileImport(e, 'vcard')}
              />
              <input
                ref={csvInputRef}
                type="file"
                accept=".csv,text/csv"
                className="hidden"
                onChange={(e) => void handleFileImport(e, 'csv')}
              />
              <input
                ref={jsonInputRef}
                type="file"
                accept=".json,application/json"
                className="hidden"
                onChange={(e) => void handleFileImport(e, 'json')}
              />

              {/* TAB 1: APPEARANCE */}
              {activeTab === 'appearance' && (
                <div className="space-y-4">
                  <h3
                    className="text-sm font-semibold uppercase tracking-wide"
                    style={{ color: 'var(--text-muted)' }}
                  >
                    {t('settings.appearance.sectionTitle')}
                  </h3>

                  {/* 6 Distinct Themes (including Monokai) */}
                  <div
                    className="rounded-xl border p-4 space-y-3"
                    style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-color)' }}
                  >
                    <div>
                      <div className="text-sm font-semibold">{t('settings.appearance.themeTitle')}</div>
                      <div className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
                        {t('settings.appearance.themeDesc')}
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                      {THEME_IDS.map((themeId) => {
                        const palette = THEME_PALETTES[themeId];
                        const selected = settings.theme === themeId;
                        return (
                          <button
                            key={themeId}
                            type="button"
                            onClick={() => void handleThemeChange(themeId)}
                            className="flex flex-col gap-2 rounded-xl border p-3 text-left text-xs font-semibold transition-all cursor-pointer"
                            style={{
                              backgroundColor: selected ? 'var(--accent-soft)' : 'var(--bg-panel)',
                              borderColor: selected ? 'var(--accent)' : 'var(--border-color)',
                              color: selected ? 'var(--accent)' : 'var(--text-primary)',
                            }}
                          >
                            <div
                              className="flex h-8 w-full items-center justify-center gap-2 rounded-lg border px-2"
                              style={{ backgroundColor: palette.app, borderColor: palette.border }}
                            >
                              <span className="h-3 w-3 rounded-full" style={{ backgroundColor: palette.sidebar }} />
                              <span className="h-3 w-3 rounded-full" style={{ backgroundColor: palette.accent }} />
                              <span className="h-3 w-3 rounded-full" style={{ backgroundColor: palette.text }} />
                            </div>
                            <div className="flex items-center justify-between gap-1">
                              <span className="truncate">{t(`settings.appearance.themes.${themeId}`)}</span>
                              {selected && <Check className="w-3.5 h-3.5 shrink-0" />}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* View Size / Zoom (100% displays as default and renders at 110% base scale) */}
                  <div
                    className="rounded-xl border p-4 space-y-3"
                    style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-color)' }}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-1.5 text-sm font-semibold">
                          <ZoomIn className="w-4 h-4" style={{ color: 'var(--accent)' }} />
                          <span>{t('settings.appearance.zoomTitle')}</span>
                        </div>
                        <div className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
                          {t('settings.appearance.zoomDesc')}
                        </div>
                      </div>
                      {Math.abs(settings.zoom_factor - DEFAULT_ZOOM_FACTOR) > 0.01 && (
                        <button
                          type="button"
                          onClick={() => void handleZoomChange(DEFAULT_ZOOM_FACTOR)}
                          className="rounded-lg border px-3 py-1.5 text-xs font-semibold cursor-pointer hover:bg-[var(--bg-hover)]"
                          style={{
                            backgroundColor: 'var(--bg-panel)',
                            borderColor: 'var(--border-color)',
                            color: 'var(--text-secondary)',
                          }}
                        >
                          {t('settings.appearance.zoomReset')}
                        </button>
                      )}
                    </div>

                    <div className="flex flex-wrap gap-2">
                      {ZOOM_LEVELS.map((factor) => {
                        const pct = Math.round(factor * 100);
                        const selected = Math.abs(settings.zoom_factor - factor) < 0.01;
                        return (
                          <button
                            key={factor}
                            type="button"
                            onClick={() => void handleZoomChange(factor)}
                            className="rounded-xl border px-3.5 py-2 text-xs font-semibold tabular-nums transition-colors cursor-pointer"
                            style={{
                              backgroundColor: selected ? 'var(--accent-soft)' : 'var(--bg-panel)',
                              borderColor: selected ? 'var(--accent)' : 'var(--border-color)',
                              color: selected ? 'var(--accent)' : 'var(--text-primary)',
                            }}
                          >
                            {pct}%
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}

              {/* TAB 2: LANGUAGE */}
              {activeTab === 'language' && (
                <div className="space-y-4">
                  <h3
                    className="text-sm font-semibold uppercase tracking-wide"
                    style={{ color: 'var(--text-muted)' }}
                  >
                    {t('settings.language.sectionTitle')}
                  </h3>

                  <div
                    className="rounded-xl border p-4 space-y-3"
                    style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-color)' }}
                  >
                    <div>
                      <div className="text-sm font-semibold">{t('settings.language.title')}</div>
                      <div className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
                        {t('settings.language.desc')}
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-2.5">
                      {SUPPORTED_LANGUAGES.map((lang) => {
                        const selected = language === lang.code;
                        return (
                          <button
                            key={lang.code}
                            type="button"
                            onClick={() => void handleLanguageChange(lang.code)}
                            className="flex items-center gap-2 rounded-xl border px-4 py-2.5 text-sm font-semibold transition-colors cursor-pointer"
                            style={{
                              backgroundColor: selected ? 'var(--accent-soft)' : 'var(--bg-panel)',
                              borderColor: selected ? 'var(--accent)' : 'var(--border-color)',
                              color: selected ? 'var(--accent)' : 'var(--text-primary)',
                            }}
                          >
                            <Globe className="w-4 h-4" />
                            <span>{lang.nativeLabel}</span>
                            {lang.nativeLabel !== lang.label && (
                              <span className="text-xs font-normal" style={{ color: 'var(--text-muted)' }}>
                                ({lang.label})
                              </span>
                            )}
                            {selected && <Check className="w-4 h-4" />}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}

              {/* TAB 3: SYNC (Simplified, auto-saving, URL-only) */}
              {activeTab === 'sync' && (
                <div className="space-y-4">
                  <h3
                    className="text-sm font-semibold uppercase tracking-wide"
                    style={{ color: 'var(--text-muted)' }}
                  >
                    {t('settings.sync.sectionTitle')}
                  </h3>

                  <div
                    className="rounded-xl border p-4 space-y-4"
                    style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-color)' }}
                  >
                    <div>
                      <div className="text-sm font-semibold">{t('settings.sync.clientTitle')}</div>
                      <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
                        {t('settings.sync.clientDesc')}
                      </p>
                    </div>

                    <div>
                      <label className="block text-xs font-semibold mb-1.5">{t('settings.sync.serverUrl')}</label>
                      <input
                        type="text"
                        value={syncServerUrl}
                        onChange={(e) => {
                          syncDirtyRef.current = true;
                          setSyncServerUrl(e.target.value);
                        }}
                        onBlur={() => {
                          if (syncDirtyRef.current) void persistSyncFields();
                        }}
                        placeholder={t('settings.sync.serverUrlPlaceholder')}
                        className="w-full px-3 py-2 rounded-xl border text-sm outline-none focus:border-[var(--accent)]"
                        style={{ backgroundColor: 'var(--bg-panel)', borderColor: 'var(--border-color)' }}
                      />
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                      <div>
                        <label className="block text-xs font-semibold mb-1.5">{t('settings.sync.proxyUrl')}</label>
                        <input
                          type="text"
                          value={syncProxyUrl}
                          onChange={(e) => {
                            syncDirtyRef.current = true;
                            setSyncProxyUrl(e.target.value);
                          }}
                          onBlur={() => {
                            if (syncDirtyRef.current) void persistSyncFields();
                          }}
                          placeholder={t('settings.sync.proxyUrlPlaceholder')}
                          className="w-full px-3 py-2 rounded-xl border text-sm outline-none focus:border-[var(--accent)]"
                          style={{ backgroundColor: 'var(--bg-panel)', borderColor: 'var(--border-color)' }}
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold mb-1.5">{t('settings.sync.timeoutLabel')}</label>
                        <input
                          type="number"
                          step="0.5"
                          min="0.5"
                          max="120"
                          value={syncTimeoutMinutes}
                          onChange={(e) => {
                            syncDirtyRef.current = true;
                            setSyncTimeoutMinutes(e.target.value);
                          }}
                          onBlur={() => {
                            if (syncDirtyRef.current) void persistSyncFields();
                          }}
                          className="w-full px-3 py-2 rounded-xl border text-sm outline-none focus:border-[var(--accent)] tabular-nums"
                          style={{ backgroundColor: 'var(--bg-panel)', borderColor: 'var(--border-color)' }}
                        />
                        <p className="text-xs mt-1" style={{ color: 'var(--text-muted)' }}>
                          {t('settings.sync.timeoutHint')}
                        </p>
                      </div>
                    </div>

                    <div
                      className="flex flex-wrap items-center justify-between gap-3 border-t pt-3.5"
                      style={{ borderColor: 'var(--border-color)' }}
                    >
                      <button
                        type="button"
                        disabled={isSyncing || !syncServerUrl.trim()}
                        onClick={() => void handleSyncNowClick()}
                        className="px-4 py-2 rounded-xl text-xs font-semibold flex items-center gap-2 cursor-pointer disabled:opacity-50"
                        style={{
                          backgroundColor: 'var(--accent)',
                          color: 'var(--accent-contrast)',
                        }}
                      >
                        <RefreshCw className={`w-4 h-4 ${isSyncing ? 'animate-spin' : ''}`} />
                        {isSyncing ? t('settings.sync.syncing') : t('settings.sync.syncNow')}
                      </button>

                      <div className="text-xs text-right space-y-0.5" style={{ color: 'var(--text-secondary)' }}>
                        <div>
                          {t('settings.sync.lastSync')}:{' '}
                          <span className="font-semibold">
                            {settings.last_sync_at
                              ? new Date(settings.last_sync_at).toLocaleString()
                              : t('settings.sync.never')}
                          </span>
                        </div>
                        {settings.last_sync_error && (
                          <div style={{ color: 'var(--danger)' }}>{settings.last_sync_error}</div>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* TAB 4: IMPORT & EXPORT */}
              {activeTab === 'importExport' && (
                <div className="space-y-4">
                  <h3
                    className="text-sm font-semibold uppercase tracking-wide"
                    style={{ color: 'var(--text-muted)' }}
                  >
                    {t('settings.importExport.sectionTitle')}
                  </h3>

                  <div
                    className="rounded-xl border p-4 space-y-3"
                    style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-color)' }}
                  >
                    <div className="flex items-start gap-2.5">
                      <FileText className="w-4.5 h-4.5 mt-0.5 shrink-0" style={{ color: 'var(--accent)' }} />
                      <div>
                        <div className="text-sm font-semibold">{t('settings.importExport.vcardTitle')}</div>
                        <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
                          {t('settings.importExport.vcardDesc')}
                        </p>
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-2.5">
                      <a
                        href="/api/export/vcard?version=3.0"
                        download
                        className="px-3.5 py-2 rounded-xl border text-xs font-semibold flex items-center gap-1.5 no-underline hover:bg-[var(--bg-hover)]"
                        style={{
                          backgroundColor: 'var(--bg-panel)',
                          borderColor: 'var(--border-color)',
                          color: 'var(--text-primary)',
                        }}
                      >
                        <Download className="w-3.5 h-3.5" />
                        {t('settings.importExport.exportVcard3')}
                      </a>
                      <a
                        href="/api/export/vcard?version=4.0"
                        download
                        className="px-3.5 py-2 rounded-xl border text-xs font-semibold flex items-center gap-1.5 no-underline hover:bg-[var(--bg-hover)]"
                        style={{
                          backgroundColor: 'var(--bg-panel)',
                          borderColor: 'var(--border-color)',
                          color: 'var(--text-primary)',
                        }}
                      >
                        <Download className="w-3.5 h-3.5" />
                        {t('settings.importExport.exportVcard4')}
                      </a>
                      <button
                        type="button"
                        onClick={() => vcardInputRef.current?.click()}
                        className="px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                        style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-contrast)' }}
                      >
                        <Upload className="w-3.5 h-3.5" />
                        {t('settings.importExport.importVcard')}
                      </button>
                    </div>
                  </div>

                  <div
                    className="rounded-xl border p-4 space-y-3"
                    style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-color)' }}
                  >
                    <div className="flex items-start gap-2.5">
                      <FileSpreadsheet className="w-4.5 h-4.5 mt-0.5 shrink-0" style={{ color: 'var(--accent)' }} />
                      <div>
                        <div className="text-sm font-semibold">{t('settings.importExport.csvTitle')}</div>
                        <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
                          {t('settings.importExport.csvDesc')}
                        </p>
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-2.5">
                      <a
                        href="/api/export/csv?format=cardium"
                        download
                        className="px-3.5 py-2 rounded-xl border text-xs font-semibold flex items-center gap-1.5 no-underline hover:bg-[var(--bg-hover)]"
                        style={{
                          backgroundColor: 'var(--bg-panel)',
                          borderColor: 'var(--border-color)',
                          color: 'var(--text-primary)',
                        }}
                      >
                        <Download className="w-3.5 h-3.5" />
                        {t('settings.importExport.exportCsvCardium')}
                      </a>
                      <a
                        href="/api/export/csv?format=google"
                        download
                        className="px-3.5 py-2 rounded-xl border text-xs font-semibold flex items-center gap-1.5 no-underline hover:bg-[var(--bg-hover)]"
                        style={{
                          backgroundColor: 'var(--bg-panel)',
                          borderColor: 'var(--border-color)',
                          color: 'var(--text-primary)',
                        }}
                      >
                        <Download className="w-3.5 h-3.5" />
                        {t('settings.importExport.exportCsvGoogle')}
                      </a>
                      <button
                        type="button"
                        onClick={() => csvInputRef.current?.click()}
                        className="px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                        style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-contrast)' }}
                      >
                        <Upload className="w-3.5 h-3.5" />
                        {t('settings.importExport.importCsv')}
                      </button>
                    </div>
                  </div>

                  {/* Duplicate Detection & Merge */}
                  {onOpenDuplicates && (
                    <div
                      className="rounded-xl border p-4 space-y-3"
                      style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-color)' }}
                    >
                      <div className="flex items-start gap-2.5">
                        <CopyCheck className="w-4.5 h-4.5 mt-0.5 shrink-0" style={{ color: 'var(--accent)' }} />
                        <div>
                          <div className="text-sm font-semibold">{t('settings.importExport.duplicatesTitle')}</div>
                          <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
                            {t('settings.importExport.duplicatesDesc')}
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onOpenDuplicates();
                        }}
                        className="px-3.5 py-2 rounded-xl border text-xs font-semibold flex items-center gap-1.5 cursor-pointer hover:bg-[var(--bg-hover)]"
                        style={{
                          backgroundColor: 'var(--bg-panel)',
                          borderColor: 'var(--border-color)',
                          color: 'var(--text-primary)',
                        }}
                      >
                        <CopyCheck className="w-3.5 h-3.5" />
                        <span>{t('settings.importExport.openDuplicates')}</span>
                      </button>
                    </div>
                  )}

                  {/* Birthdays Calendar Feed (.ics) */}
                  <div
                    className="rounded-xl border p-4 space-y-3"
                    style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-color)' }}
                  >
                    <div className="flex items-start gap-2.5">
                      <Calendar className="w-4.5 h-4.5 mt-0.5 shrink-0" style={{ color: 'var(--accent)' }} />
                      <div>
                        <div className="text-sm font-semibold">{t('settings.importExport.birthdaysIcsTitle')}</div>
                        <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
                          {t('settings.importExport.birthdaysIcsDesc')}
                        </p>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="text"
                        readOnly
                        value={api.getBirthdaysIcsUrl(settings.server_auth_token)}
                        className="flex-1 min-w-0 px-3 py-2 rounded-xl border text-xs font-mono outline-none"
                        style={{
                          backgroundColor: 'var(--bg-panel)',
                          borderColor: 'var(--border-color)',
                          color: 'var(--text-secondary)',
                        }}
                      />
                      <button
                        type="button"
                        onClick={() => void copyText('ics', api.getBirthdaysIcsUrl(settings.server_auth_token))}
                        className="px-3 py-2 rounded-xl border text-xs font-semibold flex items-center gap-1.5 cursor-pointer hover:bg-[var(--bg-hover)]"
                        style={{
                          backgroundColor: 'var(--bg-panel)',
                          borderColor: 'var(--border-color)',
                          color: 'var(--text-primary)',
                        }}
                      >
                        {copiedKey === 'ics' ? (
                          <Check className="w-3.5 h-3.5" style={{ color: 'var(--success)' }} />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                        <span>{copiedKey === 'ics' ? t('contact.copied') : t('birthdays.copyIcsUrl')}</span>
                      </button>
                      <a
                        href={api.getBirthdaysIcsUrl(settings.server_auth_token)}
                        download="cardium-birthdays.ics"
                        className="px-3 py-2 rounded-xl border text-xs font-semibold flex items-center gap-1.5 no-underline hover:bg-[var(--bg-hover)]"
                        style={{
                          backgroundColor: 'var(--bg-panel)',
                          borderColor: 'var(--border-color)',
                          color: 'var(--text-primary)',
                        }}
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>{t('birthdays.downloadIcs')}</span>
                      </a>
                    </div>
                  </div>
                </div>
              )}

              {/* TAB 5: BACKUP & RESTORE */}
              {activeTab === 'backup' && (
                <div className="space-y-4">
                  <h3
                    className="text-sm font-semibold uppercase tracking-wide"
                    style={{ color: 'var(--text-muted)' }}
                  >
                    {t('settings.backup.sectionTitle')}
                  </h3>

                  <div
                    className="rounded-xl border p-4 space-y-3"
                    style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-color)' }}
                  >
                    <div>
                      <div className="text-sm font-semibold">{t('settings.backup.jsonTitle')}</div>
                      <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
                        {t('settings.backup.jsonDesc')}
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-2.5">
                      <a
                        href="/api/export/json"
                        download
                        className="px-3.5 py-2 rounded-xl border text-xs font-semibold flex items-center gap-1.5 no-underline hover:bg-[var(--bg-hover)]"
                        style={{
                          backgroundColor: 'var(--bg-panel)',
                          borderColor: 'var(--border-color)',
                          color: 'var(--text-primary)',
                        }}
                      >
                        <Download className="w-3.5 h-3.5" />
                        {t('settings.backup.exportJson')}
                      </a>
                      <button
                        type="button"
                        onClick={() => jsonInputRef.current?.click()}
                        className="px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                        style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-contrast)' }}
                      >
                        <Upload className="w-3.5 h-3.5" />
                        {t('settings.backup.importJson')}
                      </button>
                    </div>
                  </div>

                  <div
                    className="rounded-xl border p-4 space-y-3"
                    style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-color)' }}
                  >
                    <div>
                      <div className="text-sm font-semibold">{t('settings.backup.sqliteTitle')}</div>
                      <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
                        {t('settings.backup.sqliteDesc')}
                      </p>
                    </div>
                    <a
                      href="/api/backup/sqlite"
                      download
                      className="inline-flex px-3.5 py-2 rounded-xl border text-xs font-semibold items-center gap-1.5 no-underline hover:bg-[var(--bg-hover)]"
                      style={{
                        backgroundColor: 'var(--bg-panel)',
                        borderColor: 'var(--border-color)',
                        color: 'var(--text-primary)',
                      }}
                    >
                      <Database className="w-3.5 h-3.5" />
                      {t('settings.backup.downloadSqlite')}
                    </a>
                  </div>

                  <div
                    className="rounded-xl border p-4 space-y-3"
                    style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-color)' }}
                  >
                    <div className="flex items-start gap-2.5">
                      <History className="w-4.5 h-4.5 mt-0.5 shrink-0" style={{ color: 'var(--danger)' }} />
                      <div>
                        <div className="text-sm font-semibold">{t('settings.backup.clearHistoryTitle')}</div>
                        <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
                          {t('settings.backup.clearHistoryDesc')}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowClearAllHistoryConfirm(true)}
                      className="inline-flex px-3.5 py-2 rounded-xl border text-xs font-semibold items-center gap-1.5 cursor-pointer hover:bg-[var(--danger-soft)]"
                      style={{
                        backgroundColor: 'var(--bg-panel)',
                        borderColor: 'var(--border-color)',
                        color: 'var(--danger)',
                      }}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>{t('settings.backup.clearHistoryButton')}</span>
                    </button>
                  </div>
                </div>
              )}

              {/* TAB 6: TAGS */}
              {activeTab === 'tags' && (
                <div className="space-y-4">
                  <h3
                    className="text-sm font-semibold uppercase tracking-wide"
                    style={{ color: 'var(--text-muted)' }}
                  >
                    {t('settings.tags.sectionTitle')}
                  </h3>

                  <div
                    className="rounded-xl border p-4 space-y-4"
                    style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-color)' }}
                  >
                    <div>
                      <div className="text-sm font-semibold">{t('settings.tags.title')}</div>
                      <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
                        {t('settings.tags.desc')}
                      </p>
                    </div>

                    <form onSubmit={handleCreateTag} className="flex flex-wrap items-center gap-2">
                      <input
                        type="color"
                        value={newTagColor}
                        onChange={(e) => setNewTagColor(e.target.value)}
                        className="w-9 h-9 rounded-lg border cursor-pointer p-0.5"
                        style={{ backgroundColor: 'var(--bg-panel)', borderColor: 'var(--border-color)' }}
                      />
                      <input
                        type="text"
                        value={newTagName}
                        onChange={(e) => setNewTagName(e.target.value)}
                        placeholder={t('settings.tags.newTagPlaceholder')}
                        className="flex-1 min-w-44 px-3 py-2 rounded-xl border text-sm outline-none focus:border-[var(--accent)]"
                        style={{ backgroundColor: 'var(--bg-panel)', borderColor: 'var(--border-color)' }}
                      />
                      <button
                        type="submit"
                        className="px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                        style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-contrast)' }}
                      >
                        <Plus className="w-4 h-4" />
                        {t('settings.tags.addTag')}
                      </button>
                    </form>

                    <div
                      className="divide-y border rounded-xl overflow-hidden"
                      style={{ borderColor: 'var(--border-color)', backgroundColor: 'var(--bg-panel)' }}
                    >
                      {tags.map((tag) => {
                        const isEditing = editingTagUuid === tag.uuid;
                        return (
                          <div
                            key={tag.uuid}
                            className="px-3.5 py-2.5 flex items-center justify-between gap-2 text-sm"
                            style={{ borderColor: 'var(--border-color)' }}
                          >
                            {isEditing ? (
                              <div className="flex items-center gap-2 flex-1">
                                <input
                                  type="color"
                                  value={editingTagColor}
                                  onChange={(e) => setEditingTagColor(e.target.value)}
                                  className="w-8 h-8 rounded-lg border cursor-pointer p-0.5"
                                />
                                <input
                                  type="text"
                                  value={editingTagName}
                                  onChange={(e) => setEditingTagName(e.target.value)}
                                  className="px-2.5 py-1.5 rounded-lg border text-sm flex-1"
                                  style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-color)' }}
                                />
                                <button
                                  type="button"
                                  onClick={() => void handleSaveTagEdit(tag.uuid)}
                                  className="px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer"
                                  style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-contrast)' }}
                                >
                                  {t('settings.tags.save')}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setEditingTagUuid(null)}
                                  className="px-3 py-1.5 rounded-lg border text-xs font-semibold cursor-pointer"
                                  style={{ borderColor: 'var(--border-color)' }}
                                >
                                  {t('settings.tags.cancel')}
                                </button>
                              </div>
                            ) : (
                              <>
                                <div className="flex items-center gap-2.5">
                                  <span
                                    className="w-3 h-3 rounded-full shrink-0"
                                    style={{ backgroundColor: tag.color }}
                                  />
                                  <span className="font-medium">{formatTagName(tag)}</span>
                                  {tag.is_default && (
                                    <span
                                      className="text-[11px] px-2 py-0.5 rounded-md"
                                      style={{ backgroundColor: 'var(--bg-subtle)', color: 'var(--text-muted)' }}
                                    >
                                      {t('settings.tags.defaultBadge')}
                                    </span>
                                  )}
                                </div>

                                <div className="flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditingTagUuid(tag.uuid);
                                      setEditingTagName(tag.name);
                                      setEditingTagColor(tag.color);
                                    }}
                                    className="px-2.5 py-1.5 rounded-lg border text-xs font-semibold cursor-pointer hover:bg-[var(--bg-hover)]"
                                    style={{
                                      backgroundColor: 'var(--bg-subtle)',
                                      borderColor: 'var(--border-color)',
                                      color: 'var(--text-secondary)',
                                    }}
                                  >
                                    {t('settings.tags.edit')}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setPendingDeleteTag(tag)}
                                    className="p-1.5 rounded-lg border cursor-pointer hover:bg-[var(--danger-soft)]"
                                    style={{
                                      backgroundColor: 'var(--bg-subtle)',
                                      borderColor: 'var(--border-color)',
                                      color: 'var(--danger)',
                                    }}
                                    title={t('settings.tags.delete')}
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              </>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}

              {/* TAB 7: INFO & UPDATES */}
              {activeTab === 'about' && (
                <div className="space-y-4">
                  <div
                    className="flex flex-wrap items-center justify-between gap-4 rounded-xl border p-4"
                    style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-color)' }}
                  >
                    <div className="flex items-center gap-3.5">
                      <div
                        className="h-11 w-11 shrink-0 rounded-xl flex items-center justify-center text-white"
                        style={{ backgroundColor: 'var(--accent)' }}
                      >
                        <BookUser className="h-6 w-6" />
                      </div>
                      <div>
                        <div className="text-base font-semibold tracking-tight">{t('settings.about.title')}</div>
                        <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                          {t('settings.about.subtitle')}
                        </p>
                      </div>
                    </div>
                    <a
                      href={repoUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold no-underline transition-colors hover:border-[var(--accent)] hover:text-[var(--accent)]"
                      style={{
                        backgroundColor: 'var(--bg-panel)',
                        borderColor: 'var(--border-color)',
                        color: 'var(--text-primary)',
                      }}
                    >
                      <span>{t('settings.about.githubRepo')}</span>
                      <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                  </div>

                  <div
                    className="space-y-4 rounded-xl border p-4"
                    style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-color)' }}
                  >
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div
                        className="rounded-lg border px-3.5 py-2.5"
                        style={{ backgroundColor: 'var(--bg-panel)', borderColor: 'var(--border-color)' }}
                      >
                        <div
                          className="text-[11px] font-semibold uppercase tracking-wide"
                          style={{ color: 'var(--text-muted)' }}
                        >
                          {t('settings.about.currentVersion')}
                        </div>
                        <div className="mt-1 text-base font-semibold tabular-nums">
                          v{systemInfo?.version ?? APP_VERSION}
                        </div>
                      </div>

                      <div
                        className="rounded-lg border px-3.5 py-2.5"
                        style={{ backgroundColor: 'var(--bg-panel)', borderColor: 'var(--border-color)' }}
                      >
                        <div
                          className="text-[11px] font-semibold uppercase tracking-wide"
                          style={{ color: 'var(--text-muted)' }}
                        >
                          {t('settings.about.latestVersion')}
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-2">
                          {isCheckingUpdate ? (
                            <span className="flex items-center gap-1.5 text-xs" style={{ color: 'var(--text-muted)' }}>
                              <LoaderCircle className="h-3.5 w-3.5 animate-spin" style={{ color: 'var(--accent)' }} />
                              <span>{t('settings.about.checkingUpdates')}</span>
                            </span>
                          ) : updateResult?.error === 'no-releases' ? (
                            <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
                              {t('settings.about.noReleasesYet')}
                            </span>
                          ) : updateResult?.error ? (
                            <span className="text-xs" style={{ color: 'var(--danger)' }} title={updateResult.error}>
                              {t('settings.about.checkFailed')}
                            </span>
                          ) : updateResult?.latest_version ? (
                            <>
                              <span className="text-base font-semibold tabular-nums">
                                v{updateResult.latest_version}
                              </span>
                              {updateResult.has_update ? (
                                <span
                                  className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold"
                                  style={{ backgroundColor: 'var(--success-soft)', color: 'var(--success)' }}
                                >
                                  <span
                                    className="h-1.5 w-1.5 rounded-full"
                                    style={{ backgroundColor: 'var(--success)' }}
                                  />
                                  {t('settings.about.updateAvailableBadge')}
                                </span>
                              ) : (
                                <span
                                  className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold"
                                  style={{ backgroundColor: 'var(--success-soft)', color: 'var(--success)' }}
                                >
                                  <CheckCircle2 className="h-3 w-3" />
                                  {t('settings.about.upToDateBadge')}
                                </span>
                              )}
                            </>
                          ) : (
                            <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
                              {t('settings.about.notCheckedYet')}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    <div
                      className="flex flex-wrap items-center justify-between gap-2.5 border-t pt-3"
                      style={{ borderColor: 'var(--border-color)' }}
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <a
                          href={releasesUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold no-underline transition-colors hover:border-[var(--accent)] hover:text-[var(--accent)]"
                          style={{
                            backgroundColor: 'var(--bg-panel)',
                            borderColor: 'var(--border-color)',
                            color: 'var(--text-primary)',
                          }}
                        >
                          <span>{t('settings.about.releases')}</span>
                          <ExternalLink className="h-3.5 w-3.5" />
                        </a>

                        <button
                          type="button"
                          disabled={isCheckingUpdate}
                          onClick={() => void handleCheckUpdates()}
                          className="flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50 hover:border-[var(--accent)] hover:text-[var(--accent)]"
                          style={{
                            backgroundColor: 'var(--bg-panel)',
                            borderColor: 'var(--border-color)',
                            color: 'var(--text-primary)',
                          }}
                        >
                          <RefreshCw className={`h-3.5 w-3.5 ${isCheckingUpdate ? 'animate-spin' : ''}`} />
                          <span>
                            {isCheckingUpdate ? t('settings.about.checkingUpdates') : t('settings.about.checkUpdates')}
                          </span>
                        </button>

                        {updateResult?.has_update &&
                          window.cardiumDesktop?.installUpdate &&
                          updateResult.assets.length > 0 && (
                            <button
                              type="button"
                              disabled={Boolean(updateProgress)}
                              onClick={() => void handleInstallDesktopUpdate()}
                              className="flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold cursor-pointer disabled:opacity-50"
                              style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-contrast)' }}
                            >
                              <Download className="h-3.5 w-3.5" />
                              <span>{t('settings.about.updateNow')}</span>
                            </button>
                          )}
                      </div>

                      {systemInfo && (
                        <span className="text-xs capitalize" style={{ color: 'var(--text-muted)' }}>
                          {t('settings.about.runtimeLabel')}: {systemInfo.runtime} ({systemInfo.platform}/{systemInfo.arch})
                        </span>
                      )}
                    </div>

                    {updateError && (
                      <div
                        className="rounded-lg border p-2.5 text-xs"
                        style={{
                          backgroundColor: 'var(--danger-soft)',
                          borderColor: 'var(--danger)',
                          color: 'var(--danger)',
                        }}
                      >
                        {updateError}
                      </div>
                    )}

                    {updateProgress && (
                      <div className="space-y-1.5">
                        <div className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                          {updateProgress.stage === 'installing'
                            ? t('settings.about.updatingInstalling')
                            : t('settings.about.updatingProgress', { percent: updateProgress.percent })}
                        </div>
                        <div
                          className="h-2 w-full overflow-hidden rounded-full"
                          style={{ backgroundColor: 'var(--border-color)' }}
                        >
                          <div
                            className="h-full transition-all"
                            style={{
                              width: `${Math.max(5, updateProgress.percent)}%`,
                              backgroundColor: 'var(--accent)',
                            }}
                          />
                        </div>
                      </div>
                    )}
                  </div>

                  {updateResult?.has_update && systemInfo?.runtime === 'docker' && (
                    <div
                      className="space-y-3 rounded-xl border p-4"
                      style={{ backgroundColor: 'var(--success-soft)', borderColor: 'var(--success)' }}
                    >
                      <div className="flex items-start gap-2.5">
                        <Terminal className="mt-0.5 h-4 w-4 shrink-0" style={{ color: 'var(--success)' }} />
                        <div>
                          <h3 className="text-sm font-semibold">{t('settings.about.dockerUpdateTitle')}</h3>
                          <p className="mt-0.5 text-xs" style={{ color: 'var(--text-secondary)' }}>
                            {t('settings.about.dockerUpdateHint')}
                          </p>
                        </div>
                      </div>

                      <div
                        className="flex items-center justify-between gap-2 rounded-lg border px-3 py-2"
                        style={{ backgroundColor: 'var(--bg-app)', borderColor: 'var(--border-color)' }}
                      >
                        <code className="min-w-0 flex-1 overflow-x-auto whitespace-nowrap font-mono text-xs">
                          {dockerComposeCmd}
                        </code>
                        <button
                          type="button"
                          onClick={() => void copyText('docker', dockerComposeCmd)}
                          className="flex shrink-0 items-center gap-1 rounded-md border px-2.5 py-1 text-xs font-semibold cursor-pointer"
                          style={{ backgroundColor: 'var(--bg-panel)', borderColor: 'var(--border-color)' }}
                        >
                          {copiedKey === 'docker' ? (
                            <Check className="h-3.5 w-3.5" style={{ color: 'var(--success)' }} />
                          ) : (
                            <Copy className="h-3.5 w-3.5" />
                          )}
                          <span>{copiedKey === 'docker' ? t('contact.copied') : t('contact.copy')}</span>
                        </button>
                      </div>
                    </div>
                  )}

                  <div
                    className="rounded-xl border p-4 space-y-3"
                    style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-color)' }}
                  >
                    <div className="text-sm font-semibold">{t('settings.about.statsTitle')}</div>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                      {[
                        { label: t('settings.about.totalContacts'), value: systemInfo?.contacts_count ?? '—', accent: true },
                        { label: t('settings.about.totalFolders'), value: systemInfo?.folders_count ?? '—', accent: false },
                        { label: t('settings.about.totalTags'), value: systemInfo?.tags_count ?? '—', accent: false },
                        { label: t('settings.about.totalHistory'), value: systemInfo?.history_count ?? '—', accent: false },
                      ].map((stat) => (
                        <div
                          key={stat.label}
                          className="rounded-lg border px-3.5 py-2.5"
                          style={{
                            backgroundColor: stat.accent ? 'var(--accent-soft)' : 'var(--bg-panel)',
                            borderColor: stat.accent ? 'var(--accent)' : 'var(--border-color)',
                          }}
                        >
                          <div className="text-xl font-bold tabular-nums leading-tight">{stat.value}</div>
                          <div className="text-xs mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                            {stat.label}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      <ConfirmDialog
        open={Boolean(pendingDeleteTag)}
        title={t('confirm.deleteTagTitle')}
        message={
          pendingDeleteTag
            ? t('settings.tags.confirmDelete', { name: formatTagName(pendingDeleteTag) })
            : ''
        }
        confirmLabel={t('confirm.delete')}
        cancelLabel={t('confirm.cancel')}
        onCancel={() => setPendingDeleteTag(null)}
        onConfirm={() => {
          if (pendingDeleteTag) {
            const target = pendingDeleteTag;
            setPendingDeleteTag(null);
            void confirmDeleteTag(target);
          }
        }}
      />

      <ConfirmDialog
        open={showClearAllHistoryConfirm}
        title={t('settings.backup.confirmClearAllTitle')}
        message={t('settings.backup.confirmClearAllMsg')}
        confirmLabel={t('confirm.delete')}
        cancelLabel={t('confirm.cancel')}
        onCancel={() => setShowClearAllHistoryConfirm(false)}
        onConfirm={() => {
          setShowClearAllHistoryConfirm(false);
          void handleClearAllHistory();
        }}
      />
    </>
  );
}
