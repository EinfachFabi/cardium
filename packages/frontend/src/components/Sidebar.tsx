import { type DragEvent, type FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import {
  BookUser,
  Check,
  ChevronDown,
  ChevronRight,
  Folder as FolderIcon,
  FolderInput,
  FolderOpen,
  FolderPlus,
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  Plus,
  RefreshCw,
  Settings,
  Tag as TagIcon,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { APP_VERSION, type AppSettings, type Folder, type Tag } from '@cardium/shared';
import { useI18n } from '../i18n/I18nContext';

interface SidebarProps {
  folders: Folder[];
  tags: Tag[];
  selectedFolderUuid: string | null;
  selectedTagUuid: string | null;
  totalContactsCount: number;
  folderCounts: Map<string, number>;
  tagCounts: Map<string, number>;
  isSettingsOpen: boolean;
  settings: AppSettings | null;
  isSyncing: boolean;
  onSelectAll: () => void;
  onSelectFolder: (folderUuid: string) => void;
  onSelectTag: (tagUuid: string) => void;
  onCreateFolder: (name: string, parentUuid: string | null) => Promise<void>;
  onRenameFolder: (uuid: string, name: string) => Promise<void>;
  onMoveFolder: (uuid: string, parentUuid: string | null) => Promise<void>;
  onDeleteFolder: (uuid: string) => Promise<void>;
  onMoveContactToFolder: (contactUuid: string, folderUuid: string | null) => Promise<void>;
  onOpenSettings: () => void;
  onSyncClick: () => void;
}

const WIDTH_STORAGE_KEY = 'cardium.sidebarWidth';
const COLLAPSED_STORAGE_KEY = 'cardium.sidebarCollapsed';
const MIN_WIDTH = 210;
const MAX_WIDTH = 480;
const DEFAULT_WIDTH = 268;

function collectDescendantUuids(folders: Folder[], rootUuid: string): Set<string> {
  const result = new Set<string>([rootUuid]);
  let added = true;
  while (added) {
    added = false;
    for (const f of folders) {
      if (f.parent_uuid && result.has(f.parent_uuid) && !result.has(f.uuid)) {
        result.add(f.uuid);
        added = true;
      }
    }
  }
  return result;
}

/** Floating tooltip shown next to icons while the sidebar is collapsed. */
function RailTooltip({ label }: { label: string }) {
  return (
    <span
      className="pointer-events-none absolute left-full top-1/2 z-50 ml-3 -translate-y-1/2 whitespace-nowrap rounded-lg border px-2.5 py-1 text-xs font-medium opacity-0 shadow-lg transition-opacity group-hover:opacity-100"
      style={{
        backgroundColor: 'var(--bg-panel)',
        borderColor: 'var(--border-color)',
        color: 'var(--text-primary)',
      }}
    >
      {label}
    </span>
  );
}

export function Sidebar({
  folders,
  tags,
  selectedFolderUuid,
  selectedTagUuid,
  totalContactsCount,
  folderCounts,
  tagCounts,
  isSettingsOpen,
  settings,
  isSyncing,
  onSelectAll,
  onSelectFolder,
  onSelectTag,
  onCreateFolder,
  onRenameFolder,
  onMoveFolder,
  onDeleteFolder,
  onMoveContactToFolder,
  onOpenSettings,
  onSyncClick,
}: SidebarProps) {
  const { t, formatTagName } = useI18n();

  const [width, setWidth] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem(WIDTH_STORAGE_KEY));
      if (Number.isFinite(saved) && saved >= MIN_WIDTH && saved <= MAX_WIDTH) return saved;
    } catch {
      // ignore storage errors
    }
    return DEFAULT_WIDTH;
  });

  const [collapsed, setCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem(COLLAPSED_STORAGE_KEY) === 'true';
    } catch {
      return false;
    }
  });

  const [isResizing, setIsResizing] = useState(false);
  const [expandedFolders, setExpandedFolders] = useState<Set<string>>(() => new Set());
  const [creatingParentUuid, setCreatingParentUuid] = useState<string | null | undefined>(undefined);
  const [newFolderName, setNewFolderName] = useState('');
  const [renamingUuid, setRenamingUuid] = useState<string | null>(null);
  const [renamingName, setRenamingName] = useState('');
  const [movingUuid, setMovingUuid] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const dragStateRef = useRef<{ startX: number; startWidth: number; scale: number } | null>(null);
  const widthRef = useRef(width);
  widthRef.current = width;

  const toggleCollapsed = () => {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(COLLAPSED_STORAGE_KEY, String(next));
      } catch {
        // ignore
      }
      return next;
    });
  };

  // Zoom-safe delta-based drag-to-resize (no jump or offset under CSS zoom or Electron webFrame zoom)
  useEffect(() => {
    if (!isResizing) return;

    const handleMouseMove = (e: MouseEvent) => {
      const state = dragStateRef.current;
      if (!state) return;
      const delta = (e.clientX - state.startX) / state.scale;
      const next = Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, Math.round(state.startWidth + delta)));
      setWidth(next);
    };

    const handleMouseUp = () => {
      setIsResizing(false);
      dragStateRef.current = null;
      try {
        localStorage.setItem(WIDTH_STORAGE_KEY, String(widthRef.current));
      } catch {
        // ignore
      }
    };

    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
    return () => {
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };
  }, [isResizing]);

  const startResize = (e: React.MouseEvent) => {
    e.preventDefault();
    const rectWidth = containerRef.current?.getBoundingClientRect().width ?? width;
    const scale = rectWidth > 0 && width > 0 ? rectWidth / width : 1;
    dragStateRef.current = { startX: e.clientX, startWidth: width, scale };
    setIsResizing(true);
  };

  const childrenByParent = useMemo(() => {
    const map = new Map<string | null, Folder[]>();
    for (const folder of folders) {
      const key = folder.parent_uuid ?? null;
      const list = map.get(key) ?? [];
      list.push(folder);
      map.set(key, list);
    }
    return map;
  }, [folders]);

  const toggleExpandFolder = (uuid: string) => {
    setExpandedFolders((prev) => {
      const next = new Set(prev);
      if (next.has(uuid)) next.delete(uuid);
      else next.add(uuid);
      return next;
    });
  };

  const handleSubmitCreateFolder = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = newFolderName.trim();
    if (!trimmed || creatingParentUuid === undefined) return;
    await onCreateFolder(trimmed, creatingParentUuid);
    if (creatingParentUuid) {
      setExpandedFolders((prev) => new Set(prev).add(creatingParentUuid));
    }
    setCreatingParentUuid(undefined);
    setNewFolderName('');
  };

  const handleSubmitRenameFolder = async (e: FormEvent, uuid: string) => {
    e.preventDefault();
    const trimmed = renamingName.trim();
    if (!trimmed) return;
    await onRenameFolder(uuid, trimmed);
    setRenamingUuid(null);
    setRenamingName('');
  };

  const handleDropOnTarget = async (e: DragEvent, targetFolderUuid: string | null) => {
    e.preventDefault();
    e.stopPropagation();
    setDropTarget(null);

    const draggedContact = e.dataTransfer.getData('application/x-cardium-contact');
    if (draggedContact) {
      await onMoveContactToFolder(draggedContact, targetFolderUuid);
      return;
    }

    const draggedFolder = e.dataTransfer.getData('application/x-cardium-folder');
    if (draggedFolder && draggedFolder !== targetFolderUuid) {
      const descendants = collectDescendantUuids(folders, draggedFolder);
      if (targetFolderUuid && descendants.has(targetFolderUuid)) return;
      await onMoveFolder(draggedFolder, targetFolderUuid);
      if (targetFolderUuid) {
        setExpandedFolders((prev) => new Set(prev).add(targetFolderUuid));
      }
    }
  };

  const handleDragOver = (e: DragEvent, targetKey: string) => {
    if (
      e.dataTransfer.types.includes('application/x-cardium-folder') ||
      e.dataTransfer.types.includes('application/x-cardium-contact')
    ) {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      if (dropTarget !== targetKey) setDropTarget(targetKey);
    }
  };

  const syncConfigured = Boolean(settings?.sync_server_url && settings?.sync_token);
  const syncDotColor =
    !syncConfigured
      ? null
      : settings?.last_sync_status === 'error'
        ? 'var(--danger)'
        : settings?.last_sync_status === 'success'
          ? 'var(--success)'
          : null;
  const syncTitle = syncConfigured ? t('sidebar.syncNow') : t('sidebar.syncConfigure');

  const renderFolderTree = (parentUuid: string | null, depth: number) => {
    const items = childrenByParent.get(parentUuid) ?? [];
    return items.map((folder) => {
      const children = childrenByParent.get(folder.uuid) ?? [];
      const hasChildren = children.length > 0 || creatingParentUuid === folder.uuid;
      const isExpanded = expandedFolders.has(folder.uuid);
      const isActive = selectedFolderUuid === folder.uuid && selectedTagUuid === null;
      const isDropping = dropTarget === folder.uuid;
      const count = folderCounts.get(folder.uuid) ?? 0;

      const blockedMoveTargets = movingUuid === folder.uuid ? collectDescendantUuids(folders, folder.uuid) : null;

      return (
        <div key={folder.uuid}>
          {renamingUuid === folder.uuid ? (
            <form
              onSubmit={(e) => void handleSubmitRenameFolder(e, folder.uuid)}
              className="flex items-center gap-1 py-1 pr-1.5"
              style={{ paddingLeft: `${10 + depth * 16}px` }}
            >
              <input
                type="text"
                autoFocus
                value={renamingName}
                onChange={(e) => setRenamingName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    setRenamingUuid(null);
                    setRenamingName('');
                  }
                }}
                className="flex-1 min-w-0 px-2 py-1 rounded-lg border text-sm outline-none"
                style={{
                  backgroundColor: 'var(--bg-panel)',
                  borderColor: 'var(--accent)',
                  color: 'var(--text-primary)',
                }}
              />
              <button type="submit" className="p-1 rounded cursor-pointer" style={{ color: 'var(--accent)' }}>
                <Check className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setRenamingUuid(null);
                  setRenamingName('');
                }}
                className="p-1 rounded cursor-pointer"
                style={{ color: 'var(--text-muted)' }}
              >
                <X className="w-4 h-4" />
              </button>
            </form>
          ) : (
            <div
              draggable
              onDragStart={(e) => {
                e.dataTransfer.setData('application/x-cardium-folder', folder.uuid);
                e.dataTransfer.effectAllowed = 'move';
              }}
              onDragOver={(e) => handleDragOver(e, folder.uuid)}
              onDragLeave={() => {
                if (dropTarget === folder.uuid) setDropTarget(null);
              }}
              onDrop={(e) => void handleDropOnTarget(e, folder.uuid)}
              className="group flex items-center gap-2 pr-2.5 py-2 rounded-xl text-sm font-medium cursor-pointer transition-colors hover:bg-[var(--bg-hover)]"
              style={{
                paddingLeft: `${8 + depth * 16}px`,
                backgroundColor: isDropping
                  ? 'var(--accent-soft)'
                  : isActive
                    ? 'var(--accent-soft)'
                    : undefined,
                outline: isDropping ? '1px dashed var(--accent)' : 'none',
                color: isActive ? 'var(--accent)' : 'var(--text-primary)',
              }}
              onClick={() => onSelectFolder(folder.uuid)}
            >
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  toggleExpandFolder(folder.uuid);
                }}
                className="w-4.5 h-4.5 flex items-center justify-center shrink-0 rounded hover:opacity-80 cursor-pointer"
                style={{ color: 'var(--text-muted)' }}
              >
                {hasChildren ? (
                  isExpanded ? (
                    <ChevronDown className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronRight className="w-3.5 h-3.5" />
                  )
                ) : (
                  <span className="w-3.5" />
                )}
              </button>

              {isActive || isExpanded ? (
                <FolderOpen className="w-4.5 h-4.5 shrink-0" style={{ color: 'var(--accent)' }} />
              ) : (
                <FolderIcon className="w-4.5 h-4.5 shrink-0" style={{ color: 'var(--text-secondary)' }} />
              )}

              <span className="truncate flex-1">{folder.name}</span>

              {/* Hover actions */}
              <div className="hidden group-hover:flex items-center gap-0.5 shrink-0">
                <button
                  type="button"
                  title={t('sidebar.addSubfolder')}
                  onClick={(e) => {
                    e.stopPropagation();
                    setExpandedFolders((prev) => new Set(prev).add(folder.uuid));
                    setCreatingParentUuid(folder.uuid);
                    setNewFolderName('');
                  }}
                  className="p-1 rounded hover:opacity-80 cursor-pointer"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  title={t('sidebar.renameFolder')}
                  onClick={(e) => {
                    e.stopPropagation();
                    setRenamingUuid(folder.uuid);
                    setRenamingName(folder.name);
                  }}
                  className="p-1 rounded hover:opacity-80 cursor-pointer"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  <Pencil className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  title={t('sidebar.moveFolder')}
                  onClick={(e) => {
                    e.stopPropagation();
                    setMovingUuid((prev) => (prev === folder.uuid ? null : folder.uuid));
                  }}
                  className="p-1 rounded hover:opacity-80 cursor-pointer"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  <FolderInput className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  title={t('sidebar.deleteFolder')}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (window.confirm(t('sidebar.confirmDeleteFolder', { name: folder.name }))) {
                      void onDeleteFolder(folder.uuid);
                    }
                  }}
                  className="p-1 rounded hover:opacity-80 cursor-pointer"
                  style={{ color: 'var(--danger)' }}
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>

              <span
                className="group-hover:hidden text-xs px-2 py-0.5 rounded-md tabular-nums shrink-0"
                style={{
                  backgroundColor: 'var(--bg-subtle)',
                  color: 'var(--text-muted)',
                }}
              >
                {count}
              </span>
            </div>
          )}

          {/* Inline Move-to picker */}
          {movingUuid === folder.uuid && blockedMoveTargets && (
            <div
              className="my-1.5 mr-2 p-2 rounded-xl border text-xs space-y-1.5"
              style={{
                marginLeft: `${20 + depth * 16}px`,
                backgroundColor: 'var(--bg-panel)',
                borderColor: 'var(--border-color)',
              }}
            >
              <div className="flex items-center justify-between text-xs" style={{ color: 'var(--text-muted)' }}>
                <span>{t('sidebar.moveHere')}</span>
                <button
                  type="button"
                  onClick={() => setMovingUuid(null)}
                  className="cursor-pointer hover:opacity-75"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <select
                defaultValue={folder.parent_uuid ?? '__root__'}
                onChange={(e) => {
                  const val = e.target.value === '__root__' ? null : e.target.value;
                  setMovingUuid(null);
                  void onMoveFolder(folder.uuid, val);
                }}
                className="w-full px-2 py-1.5 rounded-lg border text-xs outline-none"
                style={{
                  backgroundColor: 'var(--bg-subtle)',
                  borderColor: 'var(--border-color)',
                  color: 'var(--text-primary)',
                }}
              >
                <option value="__root__">{t('sidebar.moveToRoot')}</option>
                {folders
                  .filter((candidate) => !blockedMoveTargets.has(candidate.uuid))
                  .map((candidate) => (
                    <option key={candidate.uuid} value={candidate.uuid}>
                      {candidate.name}
                    </option>
                  ))}
              </select>
            </div>
          )}

          {/* Inline subfolder creation input */}
          {creatingParentUuid === folder.uuid && (
            <form
              onSubmit={(e) => void handleSubmitCreateFolder(e)}
              className="flex items-center gap-1 py-1 pr-2"
              style={{ paddingLeft: `${24 + depth * 16}px` }}
            >
              <input
                type="text"
                autoFocus
                value={newFolderName}
                onChange={(e) => setNewFolderName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    setCreatingParentUuid(undefined);
                    setNewFolderName('');
                  }
                }}
                placeholder={t('sidebar.folderPlaceholder')}
                className="flex-1 min-w-0 px-2 py-1 rounded-lg border text-sm outline-none"
                style={{
                  backgroundColor: 'var(--bg-panel)',
                  borderColor: 'var(--accent)',
                  color: 'var(--text-primary)',
                }}
              />
              <button type="submit" className="p-1 rounded cursor-pointer" style={{ color: 'var(--accent)' }}>
                <Check className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setCreatingParentUuid(undefined);
                  setNewFolderName('');
                }}
                className="p-1 rounded cursor-pointer"
                style={{ color: 'var(--text-muted)' }}
              >
                <X className="w-4 h-4" />
              </button>
            </form>
          )}

          {isExpanded && children.length > 0 && renderFolderTree(folder.uuid, depth + 1)}
        </div>
      );
    });
  };

  // Collapsed narrow icon rail (Tallydeck proportions)
  if (collapsed) {
    return (
      <aside
        className="w-16 shrink-0 flex flex-col items-center justify-between border-r select-none"
        style={{
          backgroundColor: 'var(--bg-sidebar)',
          borderColor: 'var(--border-color)',
        }}
      >
        <div className="flex flex-col items-center w-full">
          <div
            className="h-15 w-full flex items-center justify-center border-b"
            style={{ borderColor: 'var(--border-color)' }}
          >
            <div
              className="w-9 h-9 rounded-xl flex items-center justify-center text-white shadow-xs"
              style={{ backgroundColor: 'var(--accent)' }}
              title={`${t('app.title')} ${t('app.subtitle')}`}
            >
              <BookUser className="w-5 h-5" />
            </div>
          </div>

          <div className="flex flex-col items-center gap-2 py-3 w-full px-2.5">
            <button
              type="button"
              onClick={onSelectAll}
              aria-label={t('sidebar.allContacts')}
              className="group relative w-11 h-11 rounded-xl flex items-center justify-center cursor-pointer transition-colors hover:bg-[var(--bg-hover)]"
              style={{
                backgroundColor:
                  selectedFolderUuid === null && selectedTagUuid === null ? 'var(--accent-soft)' : undefined,
                color:
                  selectedFolderUuid === null && selectedTagUuid === null
                    ? 'var(--accent)'
                    : 'var(--text-secondary)',
              }}
            >
              <Users className="w-5 h-5" />
              <RailTooltip label={t('sidebar.allContacts')} />
            </button>

            <button
              type="button"
              onClick={toggleCollapsed}
              aria-label={t('sidebar.folders')}
              className="group relative w-11 h-11 rounded-xl flex items-center justify-center cursor-pointer transition-colors hover:bg-[var(--bg-hover)]"
              style={{
                backgroundColor: selectedFolderUuid !== null ? 'var(--accent-soft)' : undefined,
                color: selectedFolderUuid !== null ? 'var(--accent)' : 'var(--text-secondary)',
              }}
            >
              <FolderIcon className="w-5 h-5" />
              <RailTooltip label={t('sidebar.folders')} />
            </button>

            <button
              type="button"
              onClick={toggleCollapsed}
              aria-label={t('sidebar.tags')}
              className="group relative w-11 h-11 rounded-xl flex items-center justify-center cursor-pointer transition-colors hover:bg-[var(--bg-hover)]"
              style={{
                backgroundColor: selectedTagUuid !== null ? 'var(--accent-soft)' : undefined,
                color: selectedTagUuid !== null ? 'var(--accent)' : 'var(--text-secondary)',
              }}
            >
              <TagIcon className="w-5 h-5" />
              <RailTooltip label={t('sidebar.tags')} />
            </button>
          </div>
        </div>

        {/* Bottom 3 icon-only buttons stacked cleanly */}
        <div
          className="w-full border-t p-2.5 flex flex-col items-center gap-2"
          style={{ borderColor: 'var(--border-color)' }}
        >
          <button
            type="button"
            onClick={onSyncClick}
            disabled={isSyncing}
            aria-label={syncTitle}
            className="group relative w-11 h-11 rounded-xl flex items-center justify-center cursor-pointer transition-colors hover:bg-[var(--bg-hover)] disabled:opacity-50"
            style={{ color: 'var(--text-secondary)' }}
          >
            <RefreshCw className={`w-5 h-5 ${isSyncing ? 'animate-spin' : ''}`} />
            {syncDotColor && (
              <span
                className="absolute right-2 top-2 w-2 h-2 rounded-full"
                style={{ backgroundColor: syncDotColor }}
              />
            )}
            <RailTooltip label={syncTitle} />
          </button>

          <button
            type="button"
            onClick={onOpenSettings}
            aria-label={t('sidebar.settings')}
            className="group relative w-11 h-11 rounded-xl flex items-center justify-center cursor-pointer transition-colors hover:bg-[var(--bg-hover)]"
            style={{
              backgroundColor: isSettingsOpen ? 'var(--accent-soft)' : undefined,
              color: isSettingsOpen ? 'var(--accent)' : 'var(--text-secondary)',
            }}
          >
            <Settings className="w-5 h-5" />
            <RailTooltip label={t('sidebar.settings')} />
          </button>

          <button
            type="button"
            onClick={toggleCollapsed}
            aria-label={t('sidebar.expand')}
            className="group relative w-11 h-11 rounded-xl flex items-center justify-center cursor-pointer transition-colors hover:bg-[var(--bg-hover)]"
            style={{ color: 'var(--text-secondary)' }}
          >
            <PanelLeftOpen className="w-5 h-5" />
            <RailTooltip label={t('sidebar.expand')} />
          </button>
        </div>
      </aside>
    );
  }

  return (
    <div ref={containerRef} className="relative flex shrink-0" style={{ width: `${width}px` }}>
      <aside
        className="w-full flex flex-col border-r select-none overflow-hidden"
        style={{
          backgroundColor: 'var(--bg-sidebar)',
          borderColor: 'var(--border-color)',
        }}
      >
        {/* Brand Header */}
        <div
          className="h-15 px-4 flex items-center gap-3 border-b shrink-0"
          style={{ borderColor: 'var(--border-color)' }}
        >
          <div
            className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0 text-white shadow-xs"
            style={{ backgroundColor: 'var(--accent)' }}
          >
            <BookUser className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="font-semibold text-base leading-tight tracking-tight truncate">
              {t('app.title')}
            </div>
            <div className="text-xs leading-tight truncate tabular-nums" style={{ color: 'var(--text-muted)' }}>
              {t('app.subtitle')} · v{APP_VERSION}
            </div>
          </div>
        </div>

        {/* Scrollable Navigation: All Contacts -> Folders -> Tags */}
        <div className="flex-1 overflow-y-auto py-3 px-2.5 space-y-5">
          {/* All Contacts */}
          <button
            type="button"
            onClick={onSelectAll}
            onDragOver={(e) => handleDragOver(e, '__root__')}
            onDragLeave={() => {
              if (dropTarget === '__root__') setDropTarget(null);
            }}
            onDrop={(e) => void handleDropOnTarget(e, null)}
            className="w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-left text-sm font-medium cursor-pointer transition-colors hover:bg-[var(--bg-hover)]"
            style={{
              backgroundColor:
                dropTarget === '__root__'
                  ? 'var(--accent-soft)'
                  : selectedFolderUuid === null && selectedTagUuid === null
                    ? 'var(--accent-soft)'
                    : undefined,
              outline: dropTarget === '__root__' ? '1px dashed var(--accent)' : 'none',
              color:
                selectedFolderUuid === null && selectedTagUuid === null
                  ? 'var(--accent)'
                  : 'var(--text-primary)',
            }}
          >
            <span className="flex items-center gap-2.5 truncate">
              <Users className="w-4.5 h-4.5 shrink-0" />
              <span className="truncate">{t('sidebar.allContacts')}</span>
            </span>
            <span
              className="text-xs px-2 py-0.5 rounded-md tabular-nums shrink-0"
              style={{
                backgroundColor: 'var(--bg-subtle)',
                color: 'var(--text-muted)',
              }}
            >
              {totalContactsCount}
            </span>
          </button>

          {/* Folders Tree */}
          <div className="space-y-1.5">
            <div
              className="px-3 flex items-center justify-between text-xs font-semibold uppercase tracking-wider"
              style={{ color: 'var(--text-muted)' }}
              onDragOver={(e) => handleDragOver(e, '__folders_header__')}
              onDragLeave={() => {
                if (dropTarget === '__folders_header__') setDropTarget(null);
              }}
              onDrop={(e) => void handleDropOnTarget(e, null)}
            >
              <span className="flex items-center gap-1.5">
                <FolderIcon className="w-3.5 h-3.5" />
                <span>{t('sidebar.folders')}</span>
              </span>
              <button
                type="button"
                title={t('sidebar.addFolder')}
                onClick={() => {
                  setCreatingParentUuid(null);
                  setNewFolderName('');
                }}
                className="p-1 rounded-lg hover:bg-[var(--bg-hover)] cursor-pointer transition-colors"
                style={{ color: 'var(--text-secondary)' }}
              >
                <FolderPlus className="w-4 h-4" />
              </button>
            </div>

            {creatingParentUuid === null && (
              <form onSubmit={(e) => void handleSubmitCreateFolder(e)} className="flex items-center gap-1 px-1.5 py-0.5">
                <input
                  type="text"
                  autoFocus
                  value={newFolderName}
                  onChange={(e) => setNewFolderName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      setCreatingParentUuid(undefined);
                      setNewFolderName('');
                    }
                  }}
                  placeholder={t('sidebar.folderPlaceholder')}
                  className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg border text-sm outline-none"
                  style={{
                    backgroundColor: 'var(--bg-panel)',
                    borderColor: 'var(--accent)',
                    color: 'var(--text-primary)',
                  }}
                />
                <button type="submit" className="p-1 rounded cursor-pointer" style={{ color: 'var(--accent)' }}>
                  <Check className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCreatingParentUuid(undefined);
                    setNewFolderName('');
                  }}
                  className="p-1 rounded cursor-pointer"
                  style={{ color: 'var(--text-muted)' }}
                >
                  <X className="w-4 h-4" />
                </button>
              </form>
            )}

            {folders.length === 0 && creatingParentUuid === undefined ? (
              <div className="px-3 py-1 text-xs italic" style={{ color: 'var(--text-muted)' }}>
                {t('sidebar.noFolders')}
              </div>
            ) : (
              <div className="space-y-0.5">{renderFolderTree(null, 0)}</div>
            )}
          </div>

          {/* Tags Section below Folders */}
          <div className="space-y-1.5">
            <div
              className="px-3 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider"
              style={{ color: 'var(--text-muted)' }}
            >
              <TagIcon className="w-3.5 h-3.5" />
              <span>{t('sidebar.tags')}</span>
            </div>

            <div className="space-y-0.5">
              {tags.map((tag) => {
                const isActive = selectedTagUuid === tag.uuid;
                const count = tagCounts.get(tag.uuid) ?? 0;
                return (
                  <button
                    key={tag.uuid}
                    type="button"
                    onClick={() => onSelectTag(tag.uuid)}
                    className="w-full flex items-center justify-between px-3 py-2 rounded-xl text-left text-sm font-medium cursor-pointer transition-colors hover:bg-[var(--bg-hover)]"
                    style={{
                      backgroundColor: isActive ? 'var(--accent-soft)' : undefined,
                      color: isActive ? 'var(--accent)' : 'var(--text-primary)',
                    }}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <span className="w-3 h-3 rounded-full shrink-0" style={{ backgroundColor: tag.color }} />
                      <span className="truncate">{formatTagName(tag)}</span>
                    </span>
                    <span
                      className="text-xs px-2 py-0.5 rounded-md tabular-nums shrink-0"
                      style={{
                        backgroundColor: 'var(--bg-subtle)',
                        color: 'var(--text-muted)',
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

        {/* Bottom Bar: 3 larger icon-only buttons (Sync, Settings, Collapse) */}
        <div
          className="p-2.5 border-t grid grid-cols-3 gap-2 shrink-0"
          style={{ borderColor: 'var(--border-color)' }}
        >
          <button
            type="button"
            onClick={onSyncClick}
            disabled={isSyncing}
            title={syncTitle}
            aria-label={syncTitle}
            className="relative h-10 rounded-xl flex items-center justify-center cursor-pointer transition-colors hover:bg-[var(--bg-hover)] disabled:opacity-50"
            style={{ color: 'var(--text-secondary)' }}
          >
            <RefreshCw className={`w-5 h-5 ${isSyncing ? 'animate-spin' : ''}`} />
            {syncDotColor && (
              <span
                className="absolute right-2.5 top-2 w-2 h-2 rounded-full"
                style={{ backgroundColor: syncDotColor }}
              />
            )}
          </button>

          <button
            type="button"
            onClick={onOpenSettings}
            title={t('sidebar.settings')}
            aria-label={t('sidebar.settings')}
            className="h-10 rounded-xl flex items-center justify-center cursor-pointer transition-colors hover:bg-[var(--bg-hover)]"
            style={{
              backgroundColor: isSettingsOpen ? 'var(--accent-soft)' : undefined,
              color: isSettingsOpen ? 'var(--accent)' : 'var(--text-secondary)',
            }}
          >
            <Settings className="w-5 h-5" />
          </button>

          <button
            type="button"
            onClick={toggleCollapsed}
            title={t('sidebar.collapse')}
            aria-label={t('sidebar.collapse')}
            className="h-10 rounded-xl flex items-center justify-center cursor-pointer transition-colors hover:bg-[var(--bg-hover)]"
            style={{ color: 'var(--text-secondary)' }}
          >
            <PanelLeftClose className="w-5 h-5" />
          </button>
        </div>
      </aside>

      {/* Zoom-safe draggable resize handle centered on the border */}
      <div
        role="separator"
        aria-orientation="vertical"
        title={t('sidebar.resizeHint')}
        onMouseDown={startResize}
        className="group absolute top-0 -right-1 bottom-0 w-2 cursor-col-resize z-20 flex justify-center"
      >
        <div
          className="w-0.5 h-full transition-colors group-hover:bg-[var(--accent)]"
          style={{ backgroundColor: isResizing ? 'var(--accent)' : 'transparent' }}
        />
      </div>
    </div>
  );
}
