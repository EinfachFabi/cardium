import { type ChangeEvent, type FormEvent, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  Cloud,
  Copy,
  Database,
  Download,
  FileSpreadsheet,
  FileText,
  Globe,
  Monitor,
  Moon,
  Plus,
  RefreshCw,
  Sun,
  Tag as TagIcon,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  type AppSettings,
  type LanguageCode,
  SUPPORTED_LANGUAGES,
  type Tag,
  type ThemeMode,
} from '@cardium/shared';
import { api } from '../api';
import { useI18n } from '../i18n/I18nContext';

interface SettingsViewProps {
  settings: AppSettings;
  tags: Tag[];
  isSyncing: boolean;
  onClose: () => void;
  onUpdateSettings: (patch: Partial<AppSettings>) => Promise<void>;
  onRegenerateServerToken: () => Promise<void>;
  onTriggerSync: () => Promise<void>;
  onDataChanged: () => Promise<void>;
}

type SettingsTab = 'general' | 'sync' | 'importExport' | 'tags';

const TAG_COLOR_PRESETS = [
  '#3b82f6',
  '#f59e0b',
  '#10b981',
  '#ef4444',
  '#8b5cf6',
  '#ec4899',
  '#06b6d4',
  '#64748b',
];

export function SettingsView({
  settings,
  tags,
  isSyncing,
  onClose,
  onUpdateSettings,
  onRegenerateServerToken,
  onTriggerSync,
  onDataChanged,
}: SettingsViewProps) {
  const { t, language, setLanguage, formatTagName } = useI18n();
  const [activeTab, setActiveTab] = useState<SettingsTab>('general');
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; message: string } | null>(
    null,
  );

  // Sync form state
  const [syncEnabled, setSyncEnabled] = useState(settings.sync_enabled);
  const [syncServerUrl, setSyncServerUrl] = useState(settings.sync_server_url);
  const [syncToken, setSyncToken] = useState(settings.sync_token);
  const [copiedToken, setCopiedToken] = useState(false);

  // Tag management state
  const [newTagName, setNewTagName] = useState('');
  const [newTagColor, setNewTagColor] = useState(TAG_COLOR_PRESETS[2]);
  const [editingTagUuid, setEditingTagUuid] = useState<string | null>(null);
  const [editingTagName, setEditingTagName] = useState('');
  const [editingTagColor, setEditingTagColor] = useState('#5b8def');

  // File input refs
  const vcardInputRef = useRef<HTMLInputElement | null>(null);
  const csvInputRef = useRef<HTMLInputElement | null>(null);
  const jsonInputRef = useRef<HTMLInputElement | null>(null);

  const showBanner = (type: 'success' | 'error', message: string) => {
    setBanner({ type, message });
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

  const handleSaveSync = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await onUpdateSettings({
        sync_enabled: syncEnabled,
        sync_server_url: syncServerUrl.trim(),
        sync_token: syncToken.trim(),
      });
      showBanner('success', t('settings.savedToast'));
    } catch (err) {
      showBanner('error', err instanceof Error ? err.message : String(err));
    }
  };

  const handleFileImport = async (
    e: ChangeEvent<HTMLInputElement>,
    kind: 'vcard' | 'csv' | 'json',
  ) => {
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

  const handleDeleteTag = async (tag: Tag) => {
    if (!window.confirm(t('settings.tags.confirmDelete', { name: formatTagName(tag) }))) {
      return;
    }
    try {
      await api.deleteTag(tag.uuid);
      await onDataChanged();
    } catch (err) {
      showBanner('error', err instanceof Error ? err.message : String(err));
    }
  };

  const carddavUrl = `${window.location.origin}/carddav/addressbook/`;

  return (
    <main
      className="flex-1 overflow-y-auto"
      style={{ backgroundColor: 'var(--bg-app)' }}
    >
      <div className="max-w-4xl mx-auto p-6 space-y-5">
        {/* Header */}
        <div
          className="flex items-center justify-between pb-3 border-b"
          style={{ borderColor: 'var(--border-color)' }}
        >
          <h1 className="text-xl font-bold">{t('settings.title')}</h1>
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1.5 rounded border text-xs font-medium flex items-center gap-1.5 cursor-pointer"
            style={{
              backgroundColor: 'var(--bg-panel)',
              borderColor: 'var(--border-color)',
              color: 'var(--text-secondary)',
            }}
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            {t('settings.close')}
          </button>
        </div>

        {/* Sub-navigation Tabs */}
        <div
          className="flex flex-wrap gap-1 p-1 rounded border"
          style={{
            backgroundColor: 'var(--bg-sidebar)',
            borderColor: 'var(--border-color)',
          }}
        >
          {(
            [
              { id: 'general', Icon: Globe },
              { id: 'sync', Icon: Cloud },
              { id: 'importExport', Icon: Database },
              { id: 'tags', Icon: TagIcon },
            ] as const
          ).map(({ id, Icon }) => {
            const active = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => {
                  setBanner(null);
                  setActiveTab(id);
                }}
                className="px-3 py-1.5 rounded text-xs font-medium flex items-center gap-1.5 cursor-pointer transition-colors"
                style={{
                  backgroundColor: active ? 'var(--bg-panel)' : 'transparent',
                  color: active ? 'var(--text-primary)' : 'var(--text-secondary)',
                }}
              >
                <Icon className="w-3.5 h-3.5" />
                {t(`settings.tabs.${id}`)}
              </button>
            );
          })}
        </div>

        {banner && (
          <div
            className="p-3 rounded border text-xs font-medium"
            style={{
              backgroundColor:
                banner.type === 'error' ? 'var(--danger-soft)' : 'var(--accent-soft)',
              borderColor: banner.type === 'error' ? 'var(--danger)' : 'var(--accent)',
              color: banner.type === 'error' ? 'var(--danger)' : 'var(--text-primary)',
            }}
          >
            {banner.message}
          </div>
        )}

        {/* TAB 1: General (Language & Theme) */}
        {activeTab === 'general' && (
          <div className="space-y-4">
            {/* Language Switcher */}
            <div
              className="p-5 rounded border space-y-3"
              style={{
                backgroundColor: 'var(--bg-panel)',
                borderColor: 'var(--border-color)',
              }}
            >
              <div>
                <h2 className="text-sm font-semibold">{t('settings.general.languageTitle')}</h2>
                <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
                  {t('settings.general.languageDesc')}
                </p>
              </div>

              <div className="flex flex-wrap gap-2.5">
                {SUPPORTED_LANGUAGES.map((lang) => {
                  const selected = language === lang.code;
                  return (
                    <button
                      key={lang.code}
                      type="button"
                      onClick={() => void handleLanguageChange(lang.code)}
                      className="px-4 py-2 rounded border text-xs font-medium flex items-center gap-2 cursor-pointer transition-colors"
                      style={{
                        backgroundColor: selected ? 'var(--bg-active)' : 'var(--bg-subtle)',
                        borderColor: selected ? 'var(--accent)' : 'var(--border-color)',
                      }}
                    >
                      <Globe className="w-3.5 h-3.5" style={{ color: 'var(--accent)' }} />
                      <span>{lang.nativeLabel}</span>
                      {lang.nativeLabel !== lang.label && (
                        <span style={{ color: 'var(--text-muted)' }}>({lang.label})</span>
                      )}
                      {selected && <Check className="w-3.5 h-3.5" style={{ color: 'var(--accent)' }} />}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Theme Switcher */}
            <div
              className="p-5 rounded border space-y-3"
              style={{
                backgroundColor: 'var(--bg-panel)',
                borderColor: 'var(--border-color)',
              }}
            >
              <div>
                <h2 className="text-sm font-semibold">{t('settings.general.themeTitle')}</h2>
                <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
                  {t('settings.general.themeDesc')}
                </p>
              </div>

              <div className="flex flex-wrap gap-2.5">
                {(
                  [
                    { mode: 'light', labelKey: 'settings.general.themeLight', Icon: Sun },
                    { mode: 'dark', labelKey: 'settings.general.themeDark', Icon: Moon },
                    { mode: 'system', labelKey: 'settings.general.themeSystem', Icon: Monitor },
                  ] as const
                ).map(({ mode, labelKey, Icon }) => {
                  const selected = settings.theme === mode;
                  return (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => void handleThemeChange(mode)}
                      className="px-4 py-2 rounded border text-xs font-medium flex items-center gap-2 cursor-pointer transition-colors"
                      style={{
                        backgroundColor: selected ? 'var(--bg-active)' : 'var(--bg-subtle)',
                        borderColor: selected ? 'var(--accent)' : 'var(--border-color)',
                      }}
                    >
                      <Icon className="w-3.5 h-3.5" style={{ color: 'var(--accent)' }} />
                      <span>{t(labelKey)}</span>
                      {selected && <Check className="w-3.5 h-3.5" style={{ color: 'var(--accent)' }} />}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {/* TAB 2: Synchronization & CardDAV */}
        {activeTab === 'sync' && (
          <div className="space-y-4">
            <form
              onSubmit={handleSaveSync}
              className="p-5 rounded border space-y-4"
              style={{
                backgroundColor: 'var(--bg-panel)',
                borderColor: 'var(--border-color)',
              }}
            >
              <div>
                <h2 className="text-sm font-semibold">{t('settings.sync.clientTitle')}</h2>
                <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
                  {t('settings.sync.clientDesc')}
                </p>
              </div>

              <label className="flex items-center gap-2 text-xs font-medium cursor-pointer">
                <input
                  type="checkbox"
                  checked={syncEnabled}
                  onChange={(e) => setSyncEnabled(e.target.checked)}
                  className="rounded"
                />
                <span>{t('settings.sync.enableSync')}</span>
              </label>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium mb-1">
                    {t('settings.sync.serverUrl')}
                  </label>
                  <input
                    type="url"
                    value={syncServerUrl}
                    onChange={(e) => setSyncServerUrl(e.target.value)}
                    placeholder={t('settings.sync.serverUrlPlaceholder')}
                    className="w-full px-2.5 py-1.5 rounded border text-xs outline-none"
                    style={{
                      backgroundColor: 'var(--bg-subtle)',
                      borderColor: 'var(--border-color)',
                    }}
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">
                    {t('settings.sync.syncToken')}
                  </label>
                  <input
                    type="password"
                    value={syncToken}
                    onChange={(e) => setSyncToken(e.target.value)}
                    placeholder={t('settings.sync.syncTokenPlaceholder')}
                    className="w-full px-2.5 py-1.5 rounded border text-xs outline-none"
                    style={{
                      backgroundColor: 'var(--bg-subtle)',
                      borderColor: 'var(--border-color)',
                    }}
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <div className="text-xs space-y-0.5" style={{ color: 'var(--text-secondary)' }}>
                  <div>
                    {t('settings.sync.lastSync')}:{' '}
                    <span className="font-medium">
                      {settings.last_sync_at
                        ? new Date(settings.last_sync_at).toLocaleString()
                        : t('settings.sync.never')}
                    </span>
                  </div>
                  {settings.last_sync_error && (
                    <div style={{ color: 'var(--danger)' }}>{settings.last_sync_error}</div>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="submit"
                    className="px-3.5 py-1.5 rounded text-xs font-medium text-white cursor-pointer"
                    style={{ backgroundColor: 'var(--accent)' }}
                  >
                    {t('settings.sync.saveSync')}
                  </button>
                  <button
                    type="button"
                    disabled={isSyncing || !settings.sync_server_url || !settings.sync_token}
                    onClick={() => void onTriggerSync()}
                    className="px-3 py-1.5 rounded border text-xs font-medium flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    style={{
                      backgroundColor: 'var(--bg-subtle)',
                      borderColor: 'var(--border-color)',
                    }}
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
                    {isSyncing ? t('settings.sync.syncing') : t('settings.sync.syncNow')}
                  </button>
                </div>
              </div>
            </form>

            {/* Server Token & CardDAV Info */}
            <div
              className="p-5 rounded border space-y-3"
              style={{
                backgroundColor: 'var(--bg-panel)',
                borderColor: 'var(--border-color)',
              }}
            >
              <div>
                <h2 className="text-sm font-semibold">{t('settings.sync.serverTitle')}</h2>
                <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
                  {t('settings.sync.serverDesc')}
                </p>
              </div>

              <div className="space-y-2">
                <label className="block text-xs font-medium">
                  {t('settings.sync.serverTokenLabel')}
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    readOnly
                    value={settings.server_auth_token}
                    className="flex-1 px-2.5 py-1.5 rounded border text-xs font-mono"
                    style={{
                      backgroundColor: 'var(--bg-subtle)',
                      borderColor: 'var(--border-color)',
                    }}
                  />
                  <button
                    type="button"
                    onClick={async () => {
                      await navigator.clipboard.writeText(settings.server_auth_token);
                      setCopiedToken(true);
                      setTimeout(() => setCopiedToken(false), 1500);
                    }}
                    className="px-2.5 py-1.5 rounded border text-xs font-medium flex items-center gap-1 cursor-pointer"
                    style={{
                      backgroundColor: 'var(--bg-subtle)',
                      borderColor: 'var(--border-color)',
                    }}
                  >
                    {copiedToken ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    {copiedToken ? t('contact.copied') : t('contact.copy')}
                  </button>
                  <button
                    type="button"
                    onClick={() => void onRegenerateServerToken()}
                    className="px-2.5 py-1.5 rounded border text-xs font-medium cursor-pointer"
                    style={{
                      backgroundColor: 'var(--bg-subtle)',
                      borderColor: 'var(--border-color)',
                    }}
                  >
                    {t('settings.sync.regenerateToken')}
                  </button>
                </div>
              </div>

              <div className="space-y-1 pt-1">
                <div className="text-xs font-medium">{t('settings.sync.carddavUrlLabel')}</div>
                <code
                  className="block px-2.5 py-1.5 rounded border text-xs font-mono select-all"
                  style={{
                    backgroundColor: 'var(--bg-subtle)',
                    borderColor: 'var(--border-color)',
                  }}
                >
                  {carddavUrl}
                </code>
                <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  {t('settings.sync.carddavHint')}
                </p>
              </div>
            </div>
          </div>
        )}

        {/* TAB 3: Import & Export */}
        {activeTab === 'importExport' && (
          <div className="space-y-4">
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

            {/* vCard */}
            <div
              className="p-5 rounded border space-y-3"
              style={{
                backgroundColor: 'var(--bg-panel)',
                borderColor: 'var(--border-color)',
              }}
            >
              <div className="flex items-start gap-2.5">
                <FileText className="w-4 h-4 mt-0.5 shrink-0" style={{ color: 'var(--accent)' }} />
                <div>
                  <h2 className="text-sm font-semibold">{t('settings.importExport.vcardTitle')}</h2>
                  <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
                    {t('settings.importExport.vcardDesc')}
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <a
                  href="/api/export/vcard?version=3.0"
                  download
                  className="px-3 py-1.5 rounded border text-xs font-medium flex items-center gap-1.5 no-underline"
                  style={{
                    backgroundColor: 'var(--bg-subtle)',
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
                  className="px-3 py-1.5 rounded border text-xs font-medium flex items-center gap-1.5 no-underline"
                  style={{
                    backgroundColor: 'var(--bg-subtle)',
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
                  className="px-3 py-1.5 rounded text-xs font-medium text-white flex items-center gap-1.5 cursor-pointer"
                  style={{ backgroundColor: 'var(--accent)' }}
                >
                  <Upload className="w-3.5 h-3.5" />
                  {t('settings.importExport.importVcard')}
                </button>
              </div>
            </div>

            {/* CSV */}
            <div
              className="p-5 rounded border space-y-3"
              style={{
                backgroundColor: 'var(--bg-panel)',
                borderColor: 'var(--border-color)',
              }}
            >
              <div className="flex items-start gap-2.5">
                <FileSpreadsheet
                  className="w-4 h-4 mt-0.5 shrink-0"
                  style={{ color: 'var(--accent)' }}
                />
                <div>
                  <h2 className="text-sm font-semibold">{t('settings.importExport.csvTitle')}</h2>
                  <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
                    {t('settings.importExport.csvDesc')}
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <a
                  href="/api/export/csv?format=cardium"
                  download
                  className="px-3 py-1.5 rounded border text-xs font-medium flex items-center gap-1.5 no-underline"
                  style={{
                    backgroundColor: 'var(--bg-subtle)',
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
                  className="px-3 py-1.5 rounded border text-xs font-medium flex items-center gap-1.5 no-underline"
                  style={{
                    backgroundColor: 'var(--bg-subtle)',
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
                  className="px-3 py-1.5 rounded text-xs font-medium text-white flex items-center gap-1.5 cursor-pointer"
                  style={{ backgroundColor: 'var(--accent)' }}
                >
                  <Upload className="w-3.5 h-3.5" />
                  {t('settings.importExport.importCsv')}
                </button>
              </div>
            </div>

            {/* JSON & SQLite Backup */}
            <div
              className="p-5 rounded border space-y-3"
              style={{
                backgroundColor: 'var(--bg-panel)',
                borderColor: 'var(--border-color)',
              }}
            >
              <div className="flex items-start gap-2.5">
                <Database className="w-4 h-4 mt-0.5 shrink-0" style={{ color: 'var(--accent)' }} />
                <div>
                  <h2 className="text-sm font-semibold">{t('settings.importExport.jsonTitle')}</h2>
                  <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
                    {t('settings.importExport.jsonDesc')}
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <a
                  href="/api/export/json"
                  download
                  className="px-3 py-1.5 rounded border text-xs font-medium flex items-center gap-1.5 no-underline"
                  style={{
                    backgroundColor: 'var(--bg-subtle)',
                    borderColor: 'var(--border-color)',
                    color: 'var(--text-primary)',
                  }}
                >
                  <Download className="w-3.5 h-3.5" />
                  {t('settings.importExport.exportJson')}
                </a>
                <button
                  type="button"
                  onClick={() => jsonInputRef.current?.click()}
                  className="px-3 py-1.5 rounded text-xs font-medium text-white flex items-center gap-1.5 cursor-pointer"
                  style={{ backgroundColor: 'var(--accent)' }}
                >
                  <Upload className="w-3.5 h-3.5" />
                  {t('settings.importExport.importJson')}
                </button>
                <a
                  href="/api/backup/sqlite"
                  download
                  className="px-3 py-1.5 rounded border text-xs font-medium flex items-center gap-1.5 no-underline"
                  style={{
                    backgroundColor: 'var(--bg-subtle)',
                    borderColor: 'var(--border-color)',
                    color: 'var(--text-primary)',
                  }}
                >
                  <Database className="w-3.5 h-3.5" />
                  {t('settings.importExport.downloadSqlite')}
                </a>
              </div>
            </div>
          </div>
        )}

        {/* TAB 4: Tag Management */}
        {activeTab === 'tags' && (
          <div
            className="p-5 rounded border space-y-4"
            style={{
              backgroundColor: 'var(--bg-panel)',
              borderColor: 'var(--border-color)',
            }}
          >
            <div>
              <h2 className="text-sm font-semibold">{t('settings.tags.title')}</h2>
              <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
                {t('settings.tags.desc')}
              </p>
            </div>

            {/* Add New Tag Form */}
            <form onSubmit={handleCreateTag} className="flex flex-wrap items-center gap-2">
              <input
                type="color"
                value={newTagColor}
                onChange={(e) => setNewTagColor(e.target.value)}
                className="w-8 h-8 rounded border cursor-pointer p-0.5"
                style={{
                  backgroundColor: 'var(--bg-subtle)',
                  borderColor: 'var(--border-color)',
                }}
              />
              <input
                type="text"
                value={newTagName}
                onChange={(e) => setNewTagName(e.target.value)}
                placeholder={t('settings.tags.newTagPlaceholder')}
                className="flex-1 min-w-48 px-2.5 py-1.5 rounded border text-xs outline-none"
                style={{
                  backgroundColor: 'var(--bg-subtle)',
                  borderColor: 'var(--border-color)',
                }}
              />
              <button
                type="submit"
                className="px-3 py-1.5 rounded text-xs font-medium text-white flex items-center gap-1 cursor-pointer"
                style={{ backgroundColor: 'var(--accent)' }}
              >
                <Plus className="w-3.5 h-3.5" />
                {t('settings.tags.addTag')}
              </button>
            </form>

            {/* Tag List */}
            <div className="divide-y border rounded" style={{ borderColor: 'var(--border-color)' }}>
              {tags.map((tag) => {
                const isEditing = editingTagUuid === tag.uuid;
                return (
                  <div
                    key={tag.uuid}
                    className="px-3 py-2.5 flex items-center justify-between gap-2 text-xs"
                    style={{ borderColor: 'var(--border-color)' }}
                  >
                    {isEditing ? (
                      <div className="flex items-center gap-2 flex-1">
                        <input
                          type="color"
                          value={editingTagColor}
                          onChange={(e) => setEditingTagColor(e.target.value)}
                          className="w-7 h-7 rounded border cursor-pointer p-0.5"
                        />
                        <input
                          type="text"
                          value={editingTagName}
                          onChange={(e) => setEditingTagName(e.target.value)}
                          className="px-2 py-1 rounded border text-xs flex-1"
                          style={{
                            backgroundColor: 'var(--bg-subtle)',
                            borderColor: 'var(--border-color)',
                          }}
                        />
                        <button
                          type="button"
                          onClick={() => void handleSaveTagEdit(tag.uuid)}
                          className="px-2.5 py-1 rounded text-white text-xs cursor-pointer"
                          style={{ backgroundColor: 'var(--accent)' }}
                        >
                          {t('settings.tags.save')}
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingTagUuid(null)}
                          className="px-2.5 py-1 rounded border text-xs cursor-pointer"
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
                              className="text-[10px] px-1.5 py-0.5 rounded"
                              style={{
                                backgroundColor: 'var(--bg-subtle)',
                                color: 'var(--text-muted)',
                              }}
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
                            className="px-2 py-1 rounded border text-xs cursor-pointer"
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
                            onClick={() => void handleDeleteTag(tag)}
                            className="p-1 rounded border cursor-pointer"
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
        )}
      </div>
    </main>
  );
}
