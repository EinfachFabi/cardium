import {
  BookUser,
  Cloud,
  CloudAlert,
  CloudOff,
  Plus,
  RefreshCw,
  Settings,
  Tag as TagIcon,
  Users,
} from 'lucide-react';
import type { AppSettings, Tag } from '@cardium/shared';
import { useI18n } from '../i18n/I18nContext';

interface SidebarProps {
  tags: Tag[];
  selectedTagUuid: string | null;
  totalContactsCount: number;
  tagCounts: Map<string, number>;
  isSettingsOpen: boolean;
  settings: AppSettings | null;
  isSyncing: boolean;
  onSelectTag: (tagUuid: string | null) => void;
  onNewContact: () => void;
  onOpenSettings: () => void;
  onQuickSync: () => void;
}

export function Sidebar({
  tags,
  selectedTagUuid,
  totalContactsCount,
  tagCounts,
  isSettingsOpen,
  settings,
  isSyncing,
  onSelectTag,
  onNewContact,
  onOpenSettings,
  onQuickSync,
}: SidebarProps) {
  const { t, formatTagName } = useI18n();

  const syncEnabled = Boolean(settings?.sync_enabled && settings?.sync_server_url);
  const hasSyncError = syncEnabled && settings?.last_sync_status === 'error';

  return (
    <aside
      className="w-60 shrink-0 flex flex-col border-r select-none"
      style={{
        backgroundColor: 'var(--bg-sidebar)',
        borderColor: 'var(--border-color)',
      }}
    >
      {/* App Brand Header */}
      <div
        className="h-12 px-3.5 flex items-center justify-between border-b"
        style={{ borderColor: 'var(--border-color)' }}
      >
        <div className="flex items-center gap-2 min-w-0">
          <div
            className="w-7 h-7 rounded flex items-center justify-center shrink-0 text-white"
            style={{ backgroundColor: 'var(--accent)' }}
          >
            <BookUser className="w-4 h-4" />
          </div>
          <div className="truncate">
            <div className="font-semibold text-sm leading-tight truncate">
              {t('app.title')}
            </div>
            <div
              className="text-[11px] leading-tight truncate"
              style={{ color: 'var(--text-muted)' }}
            >
              {t('app.subtitle')}
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={onNewContact}
          title={t('sidebar.newContact')}
          className="px-2 py-1 rounded text-xs font-medium text-white flex items-center gap-1 cursor-pointer transition-opacity hover:opacity-90"
          style={{ backgroundColor: 'var(--accent)' }}
        >
          <Plus className="w-3.5 h-3.5" />
          <span className="hidden xl:inline">{t('sidebar.newContact')}</span>
        </button>
      </div>

      {/* Tree Navigation */}
      <div className="flex-1 overflow-y-auto py-2.5 px-2 space-y-4">
        <div>
          <div
            className="px-2 pb-1 text-[11px] font-semibold uppercase tracking-wider"
            style={{ color: 'var(--text-muted)' }}
          >
            {t('sidebar.navigation')}
          </div>
          <button
            type="button"
            onClick={() => onSelectTag(null)}
            className="w-full flex items-center justify-between px-2.5 py-1.5 rounded text-left text-xs font-medium cursor-pointer transition-colors"
            style={{
              backgroundColor:
                !isSettingsOpen && selectedTagUuid === null ? 'var(--bg-active)' : 'transparent',
              color: 'var(--text-primary)',
            }}
          >
            <span className="flex items-center gap-2 truncate">
              <Users className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--accent)' }} />
              <span className="truncate">{t('sidebar.allContacts')}</span>
            </span>
            <span
              className="text-[11px] px-1.5 py-0.5 rounded"
              style={{
                backgroundColor: 'var(--bg-subtle)',
                color: 'var(--text-secondary)',
              }}
            >
              {totalContactsCount}
            </span>
          </button>
        </div>

        {/* Tags Tree Section */}
        <div>
          <div
            className="px-2 pb-1 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider"
            style={{ color: 'var(--text-muted)' }}
          >
            <TagIcon className="w-3 h-3" />
            <span>{t('sidebar.tags')}</span>
          </div>

          <div className="space-y-0.5">
            {tags.map((tag) => {
              const isActive = !isSettingsOpen && selectedTagUuid === tag.uuid;
              const count = tagCounts.get(tag.uuid) ?? 0;
              return (
                <button
                  key={tag.uuid}
                  type="button"
                  onClick={() => onSelectTag(tag.uuid)}
                  className="w-full flex items-center justify-between px-2.5 py-1.5 rounded text-left text-xs cursor-pointer transition-colors"
                  style={{
                    backgroundColor: isActive ? 'var(--bg-active)' : 'transparent',
                    color: 'var(--text-primary)',
                  }}
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <span
                      className="w-2.5 h-2.5 rounded-full shrink-0"
                      style={{ backgroundColor: tag.color }}
                    />
                    <span className="truncate">{formatTagName(tag)}</span>
                  </span>
                  <span
                    className="text-[11px] px-1.5 py-0.5 rounded shrink-0"
                    style={{
                      backgroundColor: 'var(--bg-subtle)',
                      color: 'var(--text-secondary)',
                    }}
                  >
                    {count}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Bottom Status & Settings Footer */}
      <div
        className="p-2 border-t space-y-1"
        style={{ borderColor: 'var(--border-color)' }}
      >
        <div
          className="px-2.5 py-1.5 rounded flex items-center justify-between text-[11px]"
          style={{
            backgroundColor: 'var(--bg-subtle)',
            color: hasSyncError ? 'var(--danger)' : 'var(--text-secondary)',
          }}
        >
          <span className="flex items-center gap-1.5 truncate">
            {!syncEnabled ? (
              <>
                <CloudOff className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{t('sidebar.standalone')}</span>
              </>
            ) : hasSyncError ? (
              <>
                <CloudAlert className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{t('sidebar.syncError')}</span>
              </>
            ) : (
              <>
                <Cloud className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--success)' }} />
                <span className="truncate">{t('sidebar.syncActive')}</span>
              </>
            )}
          </span>

          {syncEnabled && (
            <button
              type="button"
              onClick={onQuickSync}
              disabled={isSyncing}
              title={t('sidebar.syncNow')}
              className="p-1 rounded hover:opacity-80 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
            </button>
          )}
        </div>

        <button
          type="button"
          onClick={onOpenSettings}
          className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded text-xs font-medium cursor-pointer transition-colors"
          style={{
            backgroundColor: isSettingsOpen ? 'var(--bg-active)' : 'transparent',
            color: 'var(--text-primary)',
          }}
        >
          <Settings className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--text-secondary)' }} />
          <span>{t('sidebar.settings')}</span>
        </button>
      </div>
    </aside>
  );
}
