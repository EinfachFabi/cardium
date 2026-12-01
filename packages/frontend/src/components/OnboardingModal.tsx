import { type ChangeEvent, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  BookUser,
  Check,
  CheckCircle2,
  Cloud,
  Database,
  FileSpreadsheet,
  FileText,
  Globe,
  Palette,
  RefreshCw,
  Upload,
} from 'lucide-react';
import {
  type AppSettings,
  type LanguageCode,
  SUPPORTED_LANGUAGES,
  THEME_IDS,
  THEME_PALETTES,
  type ThemeMode,
} from '@cardium/shared';
import { api } from '../api';
import { useI18n } from '../i18n/I18nContext';

interface OnboardingModalProps {
  settings: AppSettings;
  isSyncing: boolean;
  onUpdateSettings: (patch: Partial<AppSettings>) => Promise<void>;
  onTriggerSync: () => Promise<void>;
  onDataChanged: () => Promise<void>;
  onComplete: () => Promise<void>;
}

export function OnboardingModal({
  settings,
  isSyncing,
  onUpdateSettings,
  onTriggerSync,
  onDataChanged,
  onComplete,
}: OnboardingModalProps) {
  const { t, language, setLanguage } = useI18n();
  const [step, setStep] = useState<1 | 2>(1);
  const [syncServerUrl, setSyncServerUrl] = useState(settings.sync_server_url);
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [isImporting, setIsImporting] = useState(false);
  const [isFinishing, setIsFinishing] = useState(false);

  const vcardInputRef = useRef<HTMLInputElement | null>(null);
  const csvInputRef = useRef<HTMLInputElement | null>(null);
  const jsonInputRef = useRef<HTMLInputElement | null>(null);
  const autoDetectedLangRef = useRef(false);

  // Auto-detect German browser locale on first start if no language was stored yet
  useEffect(() => {
    if (autoDetectedLangRef.current) return;
    autoDetectedLangRef.current = true;
    try {
      const stored = localStorage.getItem('cardium.language');
      if (!stored && settings.language === 'en' && navigator.language?.toLowerCase().startsWith('de')) {
        setLanguage('de');
        void onUpdateSettings({ language: 'de' });
      }
    } catch {
      // ignore storage errors
    }
  }, [onUpdateSettings, setLanguage, settings.language]);

  const handleLanguageSelect = async (lang: LanguageCode) => {
    setLanguage(lang);
    try {
      await onUpdateSettings({ language: lang });
    } catch (err) {
      setBanner({ type: 'error', message: err instanceof Error ? err.message : String(err) });
    }
  };

  const handleThemeSelect = async (theme: ThemeMode) => {
    try {
      await onUpdateSettings({ theme });
    } catch (err) {
      setBanner({ type: 'error', message: err instanceof Error ? err.message : String(err) });
    }
  };

  const handleFileImport = async (e: ChangeEvent<HTMLInputElement>, kind: 'vcard' | 'csv' | 'json') => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setIsImporting(true);
    setBanner(null);
    try {
      const content = await file.text();
      const summary =
        kind === 'vcard'
          ? await api.importVcard(content)
          : kind === 'csv'
            ? await api.importCsv(content)
            : await api.importJson(content);

      await onDataChanged();
      setBanner({
        type: 'success',
        message: t('settings.importExport.importResult', {
          imported: summary.imported,
          updated: summary.updated,
          tagsCreated: summary.tagsCreated,
          skipped: summary.skipped,
        }),
      });
    } catch (err) {
      setBanner({ type: 'error', message: err instanceof Error ? err.message : String(err) });
    } finally {
      setIsImporting(false);
    }
  };

  const handleConnectAndSync = async () => {
    const trimmed = syncServerUrl.trim();
    if (!trimmed) return;
    setBanner(null);
    try {
      await onUpdateSettings({
        sync_enabled: true,
        sync_server_url: trimmed,
      });
      await onTriggerSync();
      setBanner({ type: 'success', message: t('onboarding.syncConnected') });
    } catch (err) {
      setBanner({ type: 'error', message: err instanceof Error ? err.message : String(err) });
    }
  };

  const handleFinish = async () => {
    setIsFinishing(true);
    try {
      await onComplete();
    } finally {
      setIsFinishing(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center p-3 sm:p-4 backdrop-blur-xs"
      style={{ backgroundColor: 'var(--modal-backdrop)' }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="onboarding-modal-title"
        className="flex max-h-[92vh] w-full max-w-2xl animate-modal-in flex-col overflow-hidden rounded-2xl border shadow-2xl"
        style={{
          backgroundColor: 'var(--bg-panel)',
          borderColor: 'var(--border-color)',
          color: 'var(--text-primary)',
        }}
      >
        {/* Header */}
        <div
          className="flex shrink-0 items-center justify-between gap-3 border-b px-6 py-5"
          style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-color)' }}
        >
          <div className="flex items-center gap-3.5 min-w-0">
            <div
              className="w-11 h-11 rounded-xl flex items-center justify-center shrink-0 text-white shadow-sm"
              style={{ backgroundColor: 'var(--accent)' }}
            >
              <BookUser className="w-6 h-6" />
            </div>
            <div className="min-w-0">
              <h2 id="onboarding-modal-title" className="text-lg font-bold tracking-tight truncate">
                {t('onboarding.welcomeTitle')}
              </h2>
              <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
                {t('onboarding.welcomeSubtitle')}
              </p>
            </div>
          </div>

          <span
            className="text-xs font-semibold px-2.5 py-1 rounded-lg border shrink-0 tabular-nums"
            style={{
              backgroundColor: 'var(--bg-panel)',
              borderColor: 'var(--border-color)',
              color: 'var(--text-secondary)',
            }}
          >
            {t('onboarding.stepOf', { current: step, total: 2 })}
          </span>
        </div>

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

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-5">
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
            </div>
          )}

          {step === 1 ? (
            <>
              {/* Language Selection */}
              <div
                className="rounded-xl border p-4 space-y-3"
                style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-color)' }}
              >
                <div className="flex items-center gap-2">
                  <Globe className="w-4 h-4 shrink-0" style={{ color: 'var(--accent)' }} />
                  <div>
                    <div className="text-sm font-semibold">{t('onboarding.languageTitle')}</div>
                    <div className="text-xs" style={{ color: 'var(--text-muted)' }}>
                      {t('onboarding.languageDesc')}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {SUPPORTED_LANGUAGES.map((lang) => {
                    const selected = language === lang.code;
                    return (
                      <button
                        key={lang.code}
                        type="button"
                        onClick={() => void handleLanguageSelect(lang.code)}
                        className="flex items-center justify-between gap-2 rounded-xl border px-4 py-3 text-sm font-semibold transition-colors cursor-pointer"
                        style={{
                          backgroundColor: selected ? 'var(--accent-soft)' : 'var(--bg-panel)',
                          borderColor: selected ? 'var(--accent)' : 'var(--border-color)',
                          color: selected ? 'var(--accent)' : 'var(--text-primary)',
                        }}
                      >
                        <span className="flex items-center gap-2">
                          <span>{lang.nativeLabel}</span>
                          {lang.nativeLabel !== lang.label && (
                            <span className="text-xs font-normal" style={{ color: 'var(--text-muted)' }}>
                              ({lang.label})
                            </span>
                          )}
                        </span>
                        {selected && <Check className="w-4 h-4 shrink-0" />}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Theme Selection */}
              <div
                className="rounded-xl border p-4 space-y-3"
                style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-color)' }}
              >
                <div className="flex items-center gap-2">
                  <Palette className="w-4 h-4 shrink-0" style={{ color: 'var(--accent)' }} />
                  <div>
                    <div className="text-sm font-semibold">{t('onboarding.themeTitle')}</div>
                    <div className="text-xs" style={{ color: 'var(--text-muted)' }}>
                      {t('onboarding.themeDesc')}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                  {THEME_IDS.map((themeId) => {
                    const palette = THEME_PALETTES[themeId];
                    const selected = settings.theme === themeId;
                    return (
                      <button
                        key={themeId}
                        type="button"
                        onClick={() => void handleThemeSelect(themeId)}
                        className="flex flex-col gap-2 rounded-xl border p-2.5 text-left text-xs font-semibold transition-all cursor-pointer"
                        style={{
                          backgroundColor: selected ? 'var(--accent-soft)' : 'var(--bg-panel)',
                          borderColor: selected ? 'var(--accent)' : 'var(--border-color)',
                          color: selected ? 'var(--accent)' : 'var(--text-primary)',
                        }}
                      >
                        <div
                          className="flex h-7 w-full items-center justify-center gap-2 rounded-lg border px-2"
                          style={{ backgroundColor: palette.app, borderColor: palette.border }}
                        >
                          <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: palette.sidebar }} />
                          <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: palette.accent }} />
                          <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: palette.text }} />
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
            </>
          ) : (
            <>
              {/* Import Existing Contacts */}
              <div
                className="rounded-xl border p-4 space-y-3"
                style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-color)' }}
              >
                <div className="flex items-center gap-2">
                  <Upload className="w-4 h-4 shrink-0" style={{ color: 'var(--accent)' }} />
                  <div>
                    <div className="text-sm font-semibold">{t('onboarding.importTitle')}</div>
                    <div className="text-xs" style={{ color: 'var(--text-muted)' }}>
                      {t('onboarding.importDesc')}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <button
                    type="button"
                    disabled={isImporting}
                    onClick={() => vcardInputRef.current?.click()}
                    className="flex flex-col items-start gap-1.5 rounded-xl border p-3 text-left transition-colors cursor-pointer hover:bg-[var(--bg-hover)] disabled:opacity-50"
                    style={{ backgroundColor: 'var(--bg-panel)', borderColor: 'var(--border-color)' }}
                  >
                    <FileText className="w-4 h-4" style={{ color: 'var(--accent)' }} />
                    <div className="text-xs font-semibold">{t('onboarding.importVcard')}</div>
                    <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                      .vcf (iOS, Android, Google)
                    </div>
                  </button>

                  <button
                    type="button"
                    disabled={isImporting}
                    onClick={() => csvInputRef.current?.click()}
                    className="flex flex-col items-start gap-1.5 rounded-xl border p-3 text-left transition-colors cursor-pointer hover:bg-[var(--bg-hover)] disabled:opacity-50"
                    style={{ backgroundColor: 'var(--bg-panel)', borderColor: 'var(--border-color)' }}
                  >
                    <FileSpreadsheet className="w-4 h-4" style={{ color: 'var(--accent)' }} />
                    <div className="text-xs font-semibold">{t('onboarding.importCsv')}</div>
                    <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                      .csv (Google & Cardium)
                    </div>
                  </button>

                  <button
                    type="button"
                    disabled={isImporting}
                    onClick={() => jsonInputRef.current?.click()}
                    className="flex flex-col items-start gap-1.5 rounded-xl border p-3 text-left transition-colors cursor-pointer hover:bg-[var(--bg-hover)] disabled:opacity-50"
                    style={{ backgroundColor: 'var(--bg-panel)', borderColor: 'var(--border-color)' }}
                  >
                    <Database className="w-4 h-4" style={{ color: 'var(--accent)' }} />
                    <div className="text-xs font-semibold">{t('onboarding.importJson')}</div>
                    <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                      .json (Cardium Backup)
                    </div>
                  </button>
                </div>
              </div>

              {/* Connect Existing Cardium Sync Server (optional) */}
              <div
                className="rounded-xl border p-4 space-y-3"
                style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-color)' }}
              >
                <div className="flex items-center gap-2">
                  <Cloud className="w-4 h-4 shrink-0" style={{ color: 'var(--accent)' }} />
                  <div>
                    <div className="text-sm font-semibold">{t('onboarding.syncTitle')}</div>
                    <div className="text-xs" style={{ color: 'var(--text-muted)' }}>
                      {t('onboarding.syncDesc')}
                    </div>
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    value={syncServerUrl}
                    onChange={(e) => setSyncServerUrl(e.target.value)}
                    placeholder={t('settings.sync.serverUrlPlaceholder')}
                    className="flex-1 px-3 py-2 rounded-xl border text-sm outline-none focus:border-[var(--accent)]"
                    style={{ backgroundColor: 'var(--bg-panel)', borderColor: 'var(--border-color)' }}
                  />
                  <button
                    type="button"
                    disabled={isSyncing || !syncServerUrl.trim()}
                    onClick={() => void handleConnectAndSync()}
                    className="px-4 py-2 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer shrink-0 disabled:opacity-50"
                    style={{
                      backgroundColor: 'var(--accent)',
                      color: 'var(--accent-contrast)',
                    }}
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
                    <span>{isSyncing ? t('settings.sync.syncing') : t('onboarding.connectSync')}</span>
                  </button>
                </div>
              </div>
            </>
          )}
        </div>

        {/* Footer */}
        <div
          className="flex shrink-0 items-center justify-between gap-3 border-t px-6 py-4"
          style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-color)' }}
        >
          {step === 1 ? (
            <button
              type="button"
              disabled={isFinishing}
              onClick={() => void handleFinish()}
              className="px-3.5 py-2 rounded-xl border text-xs font-semibold cursor-pointer hover:bg-[var(--bg-hover)] disabled:opacity-50"
              style={{
                backgroundColor: 'var(--bg-panel)',
                borderColor: 'var(--border-color)',
                color: 'var(--text-secondary)',
              }}
            >
              {t('onboarding.skip')}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                setBanner(null);
                setStep(1);
              }}
              className="px-3.5 py-2 rounded-xl border text-xs font-semibold flex items-center gap-1.5 cursor-pointer hover:bg-[var(--bg-hover)]"
              style={{
                backgroundColor: 'var(--bg-panel)',
                borderColor: 'var(--border-color)',
                color: 'var(--text-secondary)',
              }}
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>{t('onboarding.back')}</span>
            </button>
          )}

          {step === 1 ? (
            <button
              type="button"
              onClick={() => {
                setBanner(null);
                setStep(2);
              }}
              className="px-4 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-opacity hover:opacity-90"
              style={{
                backgroundColor: 'var(--accent)',
                color: 'var(--accent-contrast)',
              }}
            >
              <span>{t('onboarding.next')}</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          ) : (
            <button
              type="button"
              disabled={isFinishing}
              onClick={() => void handleFinish()}
              className="px-4 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-opacity hover:opacity-90 disabled:opacity-50"
              style={{
                backgroundColor: 'var(--accent)',
                color: 'var(--accent-contrast)',
              }}
            >
              <Check className="w-4 h-4" />
              <span>{t('onboarding.finish')}</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
