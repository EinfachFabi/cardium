import { type MouseEvent, type RefObject, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownAZ,
  ArrowUpAZ,
  Cake,
  Calendar,
  Check,
  CheckCheck,
  CheckSquare,
  ChevronRight,
  Copy,
  Download,
  FolderInput,
  Mail,
  MapPin,
  Menu,
  Phone,
  Plus,
  Search,
  Square,
  Tag as TagIcon,
  Trash2,
  X,
} from 'lucide-react';
import type { Contact, ContactSortField, Folder, SortDirection, Tag } from '@cardium/shared';
import { useI18n } from '../i18n/I18nContext';
import { getBirthdayInfo } from '../utils/birthdays';
import { ConfirmDialog } from './ConfirmDialog';

interface ContactListPaneProps {
  contacts: Contact[];
  folders: Folder[];
  tags: Tag[];
  selectedUuid: string | null;
  selectedUuids: Set<string>;
  activeFilterLabel: string;
  isBirthdaysView: boolean;
  birthdaysRange: '30d' | 'all';
  icsUrl: string;
  search: string;
  sortBy: ContactSortField;
  sortDir: SortDirection;
  searchInputRef?: RefObject<HTMLInputElement | null>;
  hiddenOnMobile?: boolean;
  onOpenMobileMenu?: () => void;
  onNewContact: () => void;
  onSearchChange: (val: string) => void;
  onSortByChange: (field: ContactSortField) => void;
  onSortDirToggle: () => void;
  onBirthdaysRangeChange: (range: '30d' | 'all') => void;
  onSelectContact: (uuid: string) => void;
  onSelectedUuidsChange: (next: Set<string>) => void;
  onBulkMoveFolder: (uuids: string[], folderUuid: string | null) => Promise<void>;
  onBulkAddTag: (uuids: string[], tagUuid: string) => Promise<void>;
  onBulkExportVcard: (uuids: string[]) => Promise<void>;
  onBulkDelete: (uuids: string[]) => Promise<void>;
}

interface ContextMenuState {
  x: number;
  y: number;
  uuids: string[];
  label: string;
}

function getInitials(contact: Contact): string {
  const f = contact.first_name.trim()[0] ?? '';
  const l = contact.last_name.trim()[0] ?? '';
  return (f + l).toUpperCase() || '?';
}

function formatDisplayName(contact: Contact, sortBy: ContactSortField, unnamedLabel: string): string {
  const first = [contact.first_name, contact.middle_name].filter(Boolean).join(' ');
  const last = contact.last_name.trim();
  if (!first && !last) return unnamedLabel;

  if (sortBy === 'first_name') {
    return [first, last].filter(Boolean).join(' ');
  }
  if (last && first) {
    return `${last}, ${first}`;
  }
  return last || first;
}

function buildIndentedFolders(folders: Folder[]): { uuid: string; label: string }[] {
  const byParent = new Map<string | null, Folder[]>();
  for (const f of folders) {
    const key = f.parent_uuid ?? null;
    const list = byParent.get(key) ?? [];
    list.push(f);
    byParent.set(key, list);
  }
  const result: { uuid: string; label: string }[] = [];
  const visit = (parent: string | null, depth: number) => {
    for (const f of byParent.get(parent) ?? []) {
      result.push({ uuid: f.uuid, label: `${'— '.repeat(depth)}${f.name}` });
      visit(f.uuid, depth + 1);
    }
  };
  visit(null, 0);
  return result;
}

export function ContactListPane({
  contacts,
  folders,
  tags,
  selectedUuid,
  selectedUuids,
  activeFilterLabel,
  isBirthdaysView,
  birthdaysRange,
  icsUrl,
  search,
  sortBy,
  sortDir,
  searchInputRef,
  hiddenOnMobile = false,
  onOpenMobileMenu,
  onNewContact,
  onSearchChange,
  onSortByChange,
  onSortDirToggle,
  onBirthdaysRangeChange,
  onSelectContact,
  onSelectedUuidsChange,
  onBulkMoveFolder,
  onBulkAddTag,
  onBulkExportVcard,
  onBulkDelete,
}: ContactListPaneProps) {
  const { t, formatTagName } = useI18n();
  const [lastToggledUuid, setLastToggledUuid] = useState<string | null>(null);
  const [pendingDeleteUuids, setPendingDeleteUuids] = useState<string[] | null>(null);
  const [copiedIcs, setCopiedIcs] = useState(false);
  const [openToolbarPopover, setOpenToolbarPopover] = useState<'folder' | 'tag' | null>(null);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [contextSubmenu, setContextSubmenu] = useState<'folder' | 'tag' | null>(null);

  const listContainerRef = useRef<HTMLDivElement | null>(null);
  const toolbarPopoverRef = useRef<HTMLDivElement | null>(null);
  const contextMenuRef = useRef<HTMLDivElement | null>(null);

  const sortFields: ContactSortField[] = ['last_name', 'first_name', 'city', 'birthday', 'updated_at'];
  const folderOptions = useMemo(() => buildIndentedFolders(folders), [folders]);

  // Scroll keyboard-selected contact into view
  useEffect(() => {
    if (!selectedUuid || !listContainerRef.current) return;
    const el = listContainerRef.current.querySelector<HTMLElement>(`[data-contact-uuid="${CSS.escape(selectedUuid)}"]`);
    el?.scrollIntoView({ block: 'nearest' });
  }, [selectedUuid]);

  // Close popovers when selection clears
  useEffect(() => {
    if (selectedUuids.size === 0) {
      setOpenToolbarPopover(null);
    }
  }, [selectedUuids.size]);

  // Close toolbar popovers and context menu on outside click or Escape
  useEffect(() => {
    if (!openToolbarPopover && !contextMenu) return;

    const handleMouseDown = (e: globalThis.MouseEvent) => {
      const target = e.target as Node | null;
      if (openToolbarPopover && toolbarPopoverRef.current && target && !toolbarPopoverRef.current.contains(target)) {
        setOpenToolbarPopover(null);
      }
      if (contextMenu && contextMenuRef.current && target && !contextMenuRef.current.contains(target)) {
        setContextMenu(null);
        setContextSubmenu(null);
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpenToolbarPopover(null);
        setContextMenu(null);
        setContextSubmenu(null);
      }
    };

    window.addEventListener('mousedown', handleMouseDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('mousedown', handleMouseDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [openToolbarPopover, contextMenu]);

  const toggleContactSelection = (uuid: string, shiftKey: boolean) => {
    const next = new Set(selectedUuids);
    if (shiftKey && lastToggledUuid) {
      const startIdx = contacts.findIndex((c) => c.uuid === lastToggledUuid);
      const endIdx = contacts.findIndex((c) => c.uuid === uuid);
      if (startIdx !== -1 && endIdx !== -1) {
        const [from, to] = startIdx < endIdx ? [startIdx, endIdx] : [endIdx, startIdx];
        for (let i = from; i <= to; i++) {
          next.add(contacts[i].uuid);
        }
        onSelectedUuidsChange(next);
        setLastToggledUuid(uuid);
        return;
      }
    }

    if (next.has(uuid)) {
      next.delete(uuid);
    } else {
      next.add(uuid);
    }
    onSelectedUuidsChange(next);
    setLastToggledUuid(uuid);
  };

  const handleRowClick = (e: MouseEvent, uuid: string) => {
    if (e.shiftKey || e.ctrlKey || e.metaKey) {
      e.preventDefault();
      toggleContactSelection(uuid, e.shiftKey);
      return;
    }
    onSelectContact(uuid);
  };

  const handleRowContextMenu = (e: MouseEvent, contact: Contact) => {
    e.preventDefault();
    setOpenToolbarPopover(null);
    setContextSubmenu(null);

    let targetUuids: string[];
    if (selectedUuids.has(contact.uuid)) {
      targetUuids = Array.from(selectedUuids);
    } else {
      targetUuids = [contact.uuid];
      onSelectedUuidsChange(new Set([contact.uuid]));
      setLastToggledUuid(contact.uuid);
    }

    const cssZoom = Number.parseFloat((document.documentElement.style as unknown as { zoom?: string }).zoom || '1') || 1;
    const viewportW = window.innerWidth / cssZoom;
    const viewportH = window.innerHeight / cssZoom;
    const menuWidth = 220;
    const menuHeight = 220;

    const rawX = e.clientX / cssZoom;
    const rawY = e.clientY / cssZoom;
    const x = Math.max(8, Math.min(rawX, viewportW - menuWidth - 8));
    const y = Math.max(8, Math.min(rawY, viewportH - menuHeight - 8));

    const label =
      targetUuids.length === 1
        ? formatDisplayName(contact, sortBy, t('list.unnamed'))
        : t('bulk.selectedCount', { count: targetUuids.length });

    setContextMenu({ x, y, uuids: targetUuids, label });
  };

  const handleCopyIcsUrl = async () => {
    try {
      await navigator.clipboard.writeText(icsUrl);
      setCopiedIcs(true);
      window.setTimeout(() => setCopiedIcs(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const selectedList = Array.from(selectedUuids);
  const showCheckboxes = selectedUuids.size > 0;
  const allDisplayedSelected = contacts.length > 0 && contacts.every((c) => selectedUuids.has(c.uuid));

  return (
    <section
      className={`${hiddenOnMobile ? 'hidden md:flex' : 'flex'} w-full md:w-72 lg:w-88 shrink-0 flex-col border-r`}
      style={{
        backgroundColor: 'var(--bg-panel)',
        borderColor: 'var(--border-color)',
      }}
    >
      {/* Top Header Bar with Mobile Menu + New Contact Button */}
      <div
        className="h-15 px-3.5 flex items-center justify-between gap-2 border-b shrink-0"
        style={{
          backgroundColor: 'var(--bg-subtle)',
          borderColor: 'var(--border-color)',
        }}
      >
        <div className="flex items-center gap-2 min-w-0">
          {onOpenMobileMenu && (
            <button
              type="button"
              onClick={onOpenMobileMenu}
              aria-label={t('mobile.openMenu')}
              className="md:hidden p-1.5 -ml-1 rounded-lg cursor-pointer hover:bg-[var(--bg-hover)]"
              style={{ color: 'var(--text-primary)' }}
            >
              <Menu className="w-5 h-5" />
            </button>
          )}
          <div className="font-semibold text-sm truncate" style={{ color: 'var(--text-primary)' }}>
            {activeFilterLabel}
          </div>
        </div>
        <button
          type="button"
          onClick={onNewContact}
          className="px-3 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 shrink-0 cursor-pointer transition-opacity hover:opacity-90"
          style={{
            backgroundColor: 'var(--accent)',
            color: 'var(--accent-contrast)',
          }}
        >
          <Plus className="w-4 h-4" />
          <span>{t('toolbar.newContact')}</span>
        </button>
      </div>

      {/* Birthdays Controls & .ics Feed Bar */}
      {isBirthdaysView && (
        <div
          className="px-3 py-2.5 border-b space-y-2 shrink-0"
          style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-color)' }}
        >
          <div className="flex items-center gap-1.5">
            {(['30d', 'all'] as const).map((range) => {
              const active = birthdaysRange === range;
              return (
                <button
                  key={range}
                  type="button"
                  onClick={() => onBirthdaysRangeChange(range)}
                  className="flex-1 px-2.5 py-1.5 rounded-lg border text-xs font-semibold cursor-pointer transition-colors"
                  style={{
                    backgroundColor: active ? 'var(--accent-soft)' : 'var(--bg-panel)',
                    borderColor: active ? 'var(--accent)' : 'var(--border-color)',
                    color: active ? 'var(--accent)' : 'var(--text-secondary)',
                  }}
                >
                  {range === '30d' ? t('birthdays.next30Days') : t('birthdays.allBirthdays')}
                </button>
              );
            })}
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => void handleCopyIcsUrl()}
              className="flex-1 px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold flex items-center justify-center gap-1.5 cursor-pointer hover:bg-[var(--bg-hover)]"
              style={{
                backgroundColor: 'var(--bg-panel)',
                borderColor: 'var(--border-color)',
                color: 'var(--text-secondary)',
              }}
            >
              {copiedIcs ? (
                <Check className="w-3.5 h-3.5" style={{ color: 'var(--success)' }} />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
              <span>{copiedIcs ? t('contact.copied') : t('birthdays.copyIcsUrl')}</span>
            </button>
            <a
              href={icsUrl}
              download="cardium-birthdays.ics"
              className="px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold flex items-center gap-1 no-underline hover:bg-[var(--bg-hover)]"
              style={{
                backgroundColor: 'var(--bg-panel)',
                borderColor: 'var(--border-color)',
                color: 'var(--text-secondary)',
              }}
              title={t('birthdays.downloadIcs')}
            >
              <Calendar className="w-3.5 h-3.5" />
              <span>.ics</span>
            </a>
          </div>
        </div>
      )}

      {/* Search & Compact Sort / Selection Action Row */}
      <div
        className="p-3 border-b space-y-2.5 shrink-0"
        style={{
          backgroundColor: 'var(--bg-subtle)',
          borderColor: 'var(--border-color)',
        }}
      >
        <div className="relative">
          <Search
            className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            style={{ color: 'var(--text-muted)' }}
          />
          <input
            ref={searchInputRef}
            type="text"
            value={search}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder={t('toolbar.searchPlaceholder')}
            className="w-full pl-9 pr-8 py-2 rounded-xl border text-sm outline-none focus:border-[var(--accent)]"
            style={{
              backgroundColor: 'var(--bg-panel)',
              borderColor: 'var(--border-color)',
              color: 'var(--text-primary)',
            }}
          />
          {search && (
            <button
              type="button"
              onClick={() => onSearchChange('')}
              title={t('toolbar.clearSearch')}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 p-0.5 rounded cursor-pointer hover:opacity-75"
              style={{ color: 'var(--text-muted)' }}
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Single compact row: switches cleanly to bulk action icons when contacts are selected without expanding */}
        <div ref={toolbarPopoverRef} className="relative flex items-center justify-between gap-1.5 text-xs min-h-[30px]">
          {selectedUuids.size > 0 ? (
            <>
              <div className="flex items-center gap-1 min-w-0">
                <span
                  className="font-semibold tabular-nums truncate"
                  style={{ color: 'var(--accent)' }}
                >
                  {t('bulk.selectedCount', { count: selectedUuids.size })}
                </span>
                <button
                  type="button"
                  onClick={() =>
                    onSelectedUuidsChange(
                      allDisplayedSelected ? new Set() : new Set(contacts.map((c) => c.uuid)),
                    )
                  }
                  title={allDisplayedSelected ? t('bulk.clear') : t('bulk.selectAll')}
                  aria-label={allDisplayedSelected ? t('bulk.clear') : t('bulk.selectAll')}
                  className="p-1 rounded-lg cursor-pointer transition-colors hover:bg-[var(--bg-hover)] shrink-0"
                  style={{ color: 'var(--accent)' }}
                >
                  <CheckCheck className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setOpenToolbarPopover(null);
                    onSelectedUuidsChange(new Set());
                  }}
                  title={t('bulk.clear')}
                  aria-label={t('bulk.clear')}
                  className="p-1 rounded-lg cursor-pointer transition-colors hover:bg-[var(--bg-hover)] shrink-0"
                  style={{ color: 'var(--text-muted)' }}
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>

              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => setOpenToolbarPopover((prev) => (prev === 'folder' ? null : 'folder'))}
                  title={t('bulk.moveFolderShort')}
                  aria-label={t('bulk.moveFolderShort')}
                  className="p-1.5 rounded-lg border cursor-pointer transition-colors hover:bg-[var(--bg-hover)]"
                  style={{
                    backgroundColor: openToolbarPopover === 'folder' ? 'var(--accent-soft)' : 'var(--bg-panel)',
                    borderColor: openToolbarPopover === 'folder' ? 'var(--accent)' : 'var(--border-color)',
                    color: openToolbarPopover === 'folder' ? 'var(--accent)' : 'var(--text-secondary)',
                  }}
                >
                  <FolderInput className="w-3.5 h-3.5" />
                </button>

                <button
                  type="button"
                  onClick={() => setOpenToolbarPopover((prev) => (prev === 'tag' ? null : 'tag'))}
                  title={t('bulk.addTagShort')}
                  aria-label={t('bulk.addTagShort')}
                  className="p-1.5 rounded-lg border cursor-pointer transition-colors hover:bg-[var(--bg-hover)]"
                  style={{
                    backgroundColor: openToolbarPopover === 'tag' ? 'var(--accent-soft)' : 'var(--bg-panel)',
                    borderColor: openToolbarPopover === 'tag' ? 'var(--accent)' : 'var(--border-color)',
                    color: openToolbarPopover === 'tag' ? 'var(--accent)' : 'var(--text-secondary)',
                  }}
                >
                  <TagIcon className="w-3.5 h-3.5" />
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setOpenToolbarPopover(null);
                    void onBulkExportVcard(selectedList);
                  }}
                  title={t('bulk.exportVcf')}
                  aria-label={t('bulk.exportVcf')}
                  className="p-1.5 rounded-lg border cursor-pointer transition-colors hover:bg-[var(--bg-hover)]"
                  style={{
                    backgroundColor: 'var(--bg-panel)',
                    borderColor: 'var(--border-color)',
                    color: 'var(--text-secondary)',
                  }}
                >
                  <Download className="w-3.5 h-3.5" />
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setOpenToolbarPopover(null);
                    setPendingDeleteUuids(selectedList);
                  }}
                  title={t('bulk.delete')}
                  aria-label={t('bulk.delete')}
                  className="p-1.5 rounded-lg border cursor-pointer transition-colors hover:bg-[var(--danger-soft)]"
                  style={{
                    backgroundColor: 'var(--bg-panel)',
                    borderColor: 'var(--border-color)',
                    color: 'var(--danger)',
                  }}
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>

              {/* Floating popover for Move to folder */}
              {openToolbarPopover === 'folder' && (
                <div
                  className="absolute right-0 top-full mt-1.5 z-40 w-52 max-h-60 overflow-y-auto rounded-xl border p-1 shadow-xl animate-modal-in"
                  style={{
                    backgroundColor: 'var(--bg-panel)',
                    borderColor: 'var(--border-color)',
                    color: 'var(--text-primary)',
                  }}
                >
                  <div
                    className="px-2.5 py-1.5 text-[11px] font-semibold uppercase tracking-wide"
                    style={{ color: 'var(--text-muted)' }}
                  >
                    {t('bulk.moveFolderShort')}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setOpenToolbarPopover(null);
                      void onBulkMoveFolder(selectedList, null);
                    }}
                    className="w-full px-2.5 py-1.5 rounded-lg text-left text-xs cursor-pointer hover:bg-[var(--bg-hover)] truncate"
                  >
                    {t('contact.noFolder')}
                  </button>
                  {folderOptions.map((opt) => (
                    <button
                      key={opt.uuid}
                      type="button"
                      onClick={() => {
                        setOpenToolbarPopover(null);
                        void onBulkMoveFolder(selectedList, opt.uuid);
                      }}
                      className="w-full px-2.5 py-1.5 rounded-lg text-left text-xs cursor-pointer hover:bg-[var(--bg-hover)] truncate"
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              )}

              {/* Floating popover for Add tag */}
              {openToolbarPopover === 'tag' && (
                <div
                  className="absolute right-0 top-full mt-1.5 z-40 w-52 max-h-60 overflow-y-auto rounded-xl border p-1 shadow-xl animate-modal-in"
                  style={{
                    backgroundColor: 'var(--bg-panel)',
                    borderColor: 'var(--border-color)',
                    color: 'var(--text-primary)',
                  }}
                >
                  <div
                    className="px-2.5 py-1.5 text-[11px] font-semibold uppercase tracking-wide"
                    style={{ color: 'var(--text-muted)' }}
                  >
                    {t('bulk.addTagShort')}
                  </div>
                  {tags.map((tag) => (
                    <button
                      key={tag.uuid}
                      type="button"
                      onClick={() => {
                        setOpenToolbarPopover(null);
                        void onBulkAddTag(selectedList, tag.uuid);
                      }}
                      className="w-full px-2.5 py-1.5 rounded-lg text-left text-xs flex items-center gap-2 cursor-pointer hover:bg-[var(--bg-hover)]"
                    >
                      <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: tag.color }} />
                      <span className="truncate">{formatTagName(tag)}</span>
                    </button>
                  ))}
                </div>
              )}
            </>
          ) : (
            <>
              <span className="truncate font-medium tabular-nums" style={{ color: 'var(--text-muted)' }}>
                {contacts.length === 1
                  ? t('toolbar.contactsCountOne')
                  : t('toolbar.contactsCount', { count: contacts.length })}
              </span>

              {!isBirthdaysView && (
                <div className="flex items-center gap-1.5 shrink-0">
                  <select
                    aria-label={t('toolbar.sortBy')}
                    value={sortBy}
                    onChange={(e) => onSortByChange(e.target.value as ContactSortField)}
                    className="px-2 py-1.5 rounded-lg border text-xs font-medium outline-none cursor-pointer"
                    style={{
                      backgroundColor: 'var(--bg-panel)',
                      borderColor: 'var(--border-color)',
                      color: 'var(--text-secondary)',
                    }}
                  >
                    {sortFields.map((field) => (
                      <option key={field} value={field}>
                        {t(`toolbar.sortOptions.${field}`)}
                      </option>
                    ))}
                  </select>

                  <button
                    type="button"
                    onClick={onSortDirToggle}
                    title={sortDir === 'asc' ? t('toolbar.sortAsc') : t('toolbar.sortDesc')}
                    className="p-1.5 rounded-lg border cursor-pointer transition-colors hover:bg-[var(--bg-hover)]"
                    style={{
                      backgroundColor: 'var(--bg-panel)',
                      borderColor: 'var(--border-color)',
                      color: 'var(--text-secondary)',
                    }}
                  >
                    {sortDir === 'asc' ? <ArrowDownAZ className="w-4 h-4" /> : <ArrowUpAZ className="w-4 h-4" />}
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {/* Contact List */}
      <div
        ref={listContainerRef}
        onScroll={() => {
          if (contextMenu) {
            setContextMenu(null);
            setContextSubmenu(null);
          }
        }}
        className="flex-1 overflow-y-auto divide-y"
        style={{ borderColor: 'var(--border-color)' }}
      >
        {contacts.length === 0 ? (
          <div className="p-8 text-center space-y-1.5">
            <div className="font-semibold text-sm" style={{ color: 'var(--text-secondary)' }}>
              {isBirthdaysView
                ? birthdaysRange === '30d'
                  ? t('birthdays.empty30Days')
                  : t('birthdays.emptyAll')
                : t('list.emptyTitle')}
            </div>
            {!isBirthdaysView && (
              <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                {search ? t('list.emptySearchHint') : t('list.emptyInitialHint')}
              </p>
            )}
          </div>
        ) : (
          contacts.map((contact) => {
            const isSelected = contact.uuid === selectedUuid;
            const isChecked = selectedUuids.has(contact.uuid);
            const primaryPhone = contact.phone_mobile || contact.phone_home || contact.phone_work;
            const primaryEmail = contact.email_private || contact.email_work;
            const bdayInfo = isBirthdaysView ? getBirthdayInfo(contact.birthday) : null;

            return (
              <div
                key={contact.uuid}
                data-contact-uuid={contact.uuid}
                draggable
                onDragStart={(e) => {
                  if (isChecked && selectedUuids.size > 1) {
                    e.dataTransfer.setData('application/x-cardium-contacts', JSON.stringify(selectedList));
                  } else {
                    e.dataTransfer.setData('application/x-cardium-contact', contact.uuid);
                  }
                  e.dataTransfer.effectAllowed = 'move';
                }}
                onClick={(e) => handleRowClick(e, contact.uuid)}
                onContextMenu={(e) => handleRowContextMenu(e, contact)}
                className="group w-full px-3 py-3 text-left flex items-start gap-2.5 cursor-pointer transition-colors border-l-3 hover:bg-[var(--bg-hover)]"
                style={{
                  backgroundColor: isChecked
                    ? 'var(--accent-soft)'
                    : isSelected
                      ? 'var(--bg-active)'
                      : undefined,
                  borderLeftColor: isSelected || isChecked ? 'var(--accent)' : 'transparent',
                  borderBottomColor: 'var(--border-color)',
                }}
              >
                <button
                  type="button"
                  aria-label={t('bulk.selectMode')}
                  onClick={(e) => {
                    e.stopPropagation();
                    toggleContactSelection(contact.uuid, e.shiftKey);
                  }}
                  className={`mt-2 shrink-0 cursor-pointer transition-opacity ${
                    showCheckboxes ? 'opacity-100 w-4' : 'opacity-0 group-hover:opacity-100 w-0 group-hover:w-4 overflow-hidden'
                  }`}
                  style={{ color: isChecked ? 'var(--accent)' : 'var(--text-muted)' }}
                >
                  {isChecked ? <CheckSquare className="w-4 h-4" /> : <Square className="w-4 h-4" />}
                </button>

                {contact.photo ? (
                  <img
                    src={contact.photo}
                    alt=""
                    className="w-9 h-9 rounded-full object-cover shrink-0 mt-0.5 border"
                    style={{ borderColor: 'var(--border-color)' }}
                  />
                ) : (
                  <div
                    className="w-9 h-9 rounded-full flex items-center justify-center text-xs font-semibold shrink-0 mt-0.5"
                    style={{
                      backgroundColor: 'var(--accent-soft)',
                      color: 'var(--accent)',
                    }}
                  >
                    {getInitials(contact)}
                  </div>
                )}

                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-sm truncate">
                      {formatDisplayName(contact, sortBy, t('list.unnamed'))}
                    </span>
                    {bdayInfo ? (
                      <span
                        className="text-[11px] font-semibold px-1.5 py-0.5 rounded-md tabular-nums shrink-0"
                        style={{
                          backgroundColor: bdayInfo.daysUntil === 0 ? 'var(--success-soft)' : 'var(--accent-soft)',
                          color: bdayInfo.daysUntil === 0 ? 'var(--success)' : 'var(--accent)',
                        }}
                      >
                        {bdayInfo.daysUntil === 0
                          ? t('birthdays.today')
                          : bdayInfo.daysUntil === 1
                            ? t('birthdays.tomorrow')
                            : t('birthdays.inDays', { days: bdayInfo.daysUntil })}
                      </span>
                    ) : (
                      contact.birthday && (
                        <span
                          className="flex items-center gap-1 text-[11px] tabular-nums shrink-0"
                          style={{ color: 'var(--text-muted)' }}
                          title={contact.birthday}
                        >
                          <Cake className="w-3 h-3" />
                          <span>{contact.birthday.replace(/^--/, '')}</span>
                        </span>
                      )
                    )}
                  </div>

                  {bdayInfo && (
                    <div className="flex items-center gap-2 text-xs tabular-nums" style={{ color: 'var(--text-secondary)' }}>
                      <span className="flex items-center gap-1">
                        <Cake className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--accent)' }} />
                        <span>{contact.birthday.replace(/^--/, '')}</span>
                      </span>
                      {bdayInfo.turningAge !== null && (
                        <span style={{ color: 'var(--text-muted)' }}>
                          · {t('birthdays.turnsAge', { age: bdayInfo.turningAge })}
                        </span>
                      )}
                    </div>
                  )}

                  {!bdayInfo && (primaryPhone || primaryEmail || contact.city) && (
                    <div
                      className="flex items-center gap-3 text-xs truncate"
                      style={{ color: 'var(--text-secondary)' }}
                    >
                      {primaryPhone && (
                        <span className="flex items-center gap-1 truncate">
                          <Phone className="w-3.5 h-3.5 shrink-0" />
                          <span className="truncate">{primaryPhone}</span>
                        </span>
                      )}
                      {!primaryPhone && primaryEmail && (
                        <span className="flex items-center gap-1 truncate">
                          <Mail className="w-3.5 h-3.5 shrink-0" />
                          <span className="truncate">{primaryEmail}</span>
                        </span>
                      )}
                      {contact.city && (
                        <span className="flex items-center gap-1 truncate">
                          <MapPin className="w-3.5 h-3.5 shrink-0" />
                          <span className="truncate">{contact.city}</span>
                        </span>
                      )}
                    </div>
                  )}

                  {contact.tags.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pt-0.5">
                      {contact.tags.map((tag) => (
                        <span
                          key={tag.uuid}
                          className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[11px] font-medium"
                          style={{
                            backgroundColor: 'var(--bg-subtle)',
                            color: 'var(--text-secondary)',
                          }}
                        >
                          <span className="w-2 h-2 rounded-full" style={{ backgroundColor: tag.color }} />
                          {formatTagName(tag)}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Right-click Context Menu */}
      {contextMenu && (
        <div
          ref={contextMenuRef}
          role="menu"
          className="fixed z-50 w-56 rounded-xl border p-1.5 shadow-2xl animate-modal-in text-xs"
          style={{
            left: `${contextMenu.x}px`,
            top: `${contextMenu.y}px`,
            backgroundColor: 'var(--bg-panel)',
            borderColor: 'var(--border-color)',
            color: 'var(--text-primary)',
          }}
        >
          <div
            className="px-2.5 py-1.5 text-[11px] font-semibold truncate border-b mb-1"
            style={{ color: 'var(--text-muted)', borderColor: 'var(--border-color)' }}
          >
            {contextMenu.label}
          </div>

          <button
            type="button"
            role="menuitem"
            onClick={() => setContextSubmenu((prev) => (prev === 'folder' ? null : 'folder'))}
            className="w-full px-2.5 py-2 rounded-lg flex items-center justify-between gap-2 cursor-pointer hover:bg-[var(--bg-hover)]"
          >
            <span className="flex items-center gap-2 font-medium">
              <FolderInput className="w-3.5 h-3.5" style={{ color: 'var(--text-secondary)' }} />
              <span>{t('bulk.moveFolderShort')}</span>
            </span>
            <ChevronRight
              className={`w-3.5 h-3.5 transition-transform ${contextSubmenu === 'folder' ? 'rotate-90' : ''}`}
              style={{ color: 'var(--text-muted)' }}
            />
          </button>

          {contextSubmenu === 'folder' && (
            <div
              className="my-1 ml-2 pl-2 border-l max-h-40 overflow-y-auto space-y-0.5"
              style={{ borderColor: 'var(--border-color)' }}
            >
              <button
                type="button"
                onClick={() => {
                  const uuids = contextMenu.uuids;
                  setContextMenu(null);
                  setContextSubmenu(null);
                  void onBulkMoveFolder(uuids, null);
                }}
                className="w-full px-2 py-1.5 rounded-lg text-left cursor-pointer hover:bg-[var(--bg-hover)] truncate"
              >
                {t('contact.noFolder')}
              </button>
              {folderOptions.map((opt) => (
                <button
                  key={opt.uuid}
                  type="button"
                  onClick={() => {
                    const uuids = contextMenu.uuids;
                    setContextMenu(null);
                    setContextSubmenu(null);
                    void onBulkMoveFolder(uuids, opt.uuid);
                  }}
                  className="w-full px-2 py-1.5 rounded-lg text-left cursor-pointer hover:bg-[var(--bg-hover)] truncate"
                >
                  {opt.label}
                </button>
              ))}
            </div>
          )}

          <button
            type="button"
            role="menuitem"
            onClick={() => setContextSubmenu((prev) => (prev === 'tag' ? null : 'tag'))}
            className="w-full px-2.5 py-2 rounded-lg flex items-center justify-between gap-2 cursor-pointer hover:bg-[var(--bg-hover)]"
          >
            <span className="flex items-center gap-2 font-medium">
              <TagIcon className="w-3.5 h-3.5" style={{ color: 'var(--text-secondary)' }} />
              <span>{t('bulk.addTagShort')}</span>
            </span>
            <ChevronRight
              className={`w-3.5 h-3.5 transition-transform ${contextSubmenu === 'tag' ? 'rotate-90' : ''}`}
              style={{ color: 'var(--text-muted)' }}
            />
          </button>

          {contextSubmenu === 'tag' && (
            <div
              className="my-1 ml-2 pl-2 border-l max-h-40 overflow-y-auto space-y-0.5"
              style={{ borderColor: 'var(--border-color)' }}
            >
              {tags.map((tag) => (
                <button
                  key={tag.uuid}
                  type="button"
                  onClick={() => {
                    const uuids = contextMenu.uuids;
                    setContextMenu(null);
                    setContextSubmenu(null);
                    void onBulkAddTag(uuids, tag.uuid);
                  }}
                  className="w-full px-2 py-1.5 rounded-lg text-left flex items-center gap-2 cursor-pointer hover:bg-[var(--bg-hover)]"
                >
                  <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: tag.color }} />
                  <span className="truncate">{formatTagName(tag)}</span>
                </button>
              ))}
            </div>
          )}

          <button
            type="button"
            role="menuitem"
            onClick={() => {
              const uuids = contextMenu.uuids;
              setContextMenu(null);
              setContextSubmenu(null);
              void onBulkExportVcard(uuids);
            }}
            className="w-full px-2.5 py-2 rounded-lg flex items-center gap-2 font-medium cursor-pointer hover:bg-[var(--bg-hover)]"
          >
            <Download className="w-3.5 h-3.5" style={{ color: 'var(--text-secondary)' }} />
            <span>{t('bulk.exportVcf')}</span>
          </button>

          <div className="my-1 border-t" style={{ borderColor: 'var(--border-color)' }} />

          <button
            type="button"
            role="menuitem"
            onClick={() => {
              const uuids = contextMenu.uuids;
              setContextMenu(null);
              setContextSubmenu(null);
              setPendingDeleteUuids(uuids);
            }}
            className="w-full px-2.5 py-2 rounded-lg flex items-center gap-2 font-medium cursor-pointer hover:bg-[var(--danger-soft)]"
            style={{ color: 'var(--danger)' }}
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>{t('bulk.delete')}</span>
          </button>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(pendingDeleteUuids && pendingDeleteUuids.length > 0)}
        title={t('bulk.confirmDeleteTitle')}
        message={t('bulk.confirmDeleteMsg', { count: pendingDeleteUuids?.length ?? 0 })}
        confirmLabel={t('confirm.delete')}
        cancelLabel={t('confirm.cancel')}
        onCancel={() => setPendingDeleteUuids(null)}
        onConfirm={() => {
          const uuids = pendingDeleteUuids ?? [];
          setPendingDeleteUuids(null);
          if (uuids.length > 0) {
            void onBulkDelete(uuids);
          }
        }}
      />
    </section>
  );
}
