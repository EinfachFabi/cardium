import { type MouseEvent, type RefObject, useEffect, useRef, useState } from 'react';
import {
  ArrowDownAZ,
  ArrowUpAZ,
  Cake,
  Calendar,
  Check,
  CheckSquare,
  Copy,
  Download,
  Mail,
  MapPin,
  Menu,
  Phone,
  Plus,
  Search,
  Square,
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
  const [selectionMode, setSelectionMode] = useState(false);
  const [lastToggledUuid, setLastToggledUuid] = useState<string | null>(null);
  const [showBulkDeleteConfirm, setShowBulkDeleteConfirm] = useState(false);
  const [copiedIcs, setCopiedIcs] = useState(false);
  const listContainerRef = useRef<HTMLDivElement | null>(null);

  const sortFields: ContactSortField[] = ['last_name', 'first_name', 'city', 'birthday', 'updated_at'];

  // Scroll keyboard-selected contact into view
  useEffect(() => {
    if (!selectedUuid || !listContainerRef.current) return;
    const el = listContainerRef.current.querySelector<HTMLElement>(`[data-contact-uuid="${CSS.escape(selectedUuid)}"]`);
    el?.scrollIntoView({ block: 'nearest' });
  }, [selectedUuid]);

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
    if (selectionMode || selectedUuids.size > 0) {
      toggleContactSelection(uuid, false);
      return;
    }
    onSelectContact(uuid);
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
  const showCheckboxes = selectionMode || selectedUuids.size > 0;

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

      {/* Search & Sort Controls */}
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

        <div className="flex items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-1.5 min-w-0">
            <button
              type="button"
              onClick={() => {
                if (selectionMode || selectedUuids.size > 0) {
                  setSelectionMode(false);
                  onSelectedUuidsChange(new Set());
                } else {
                  setSelectionMode(true);
                }
              }}
              title={t('bulk.selectMode')}
              className="p-1.5 rounded-lg border cursor-pointer transition-colors hover:bg-[var(--bg-hover)] shrink-0"
              style={{
                backgroundColor: showCheckboxes ? 'var(--accent-soft)' : 'var(--bg-panel)',
                borderColor: showCheckboxes ? 'var(--accent)' : 'var(--border-color)',
                color: showCheckboxes ? 'var(--accent)' : 'var(--text-secondary)',
              }}
            >
              <CheckSquare className="w-3.5 h-3.5" />
            </button>
            <span className="truncate font-medium tabular-nums" style={{ color: 'var(--text-muted)' }}>
              {contacts.length === 1
                ? t('toolbar.contactsCountOne')
                : t('toolbar.contactsCount', { count: contacts.length })}
            </span>
          </div>

          {!isBirthdaysView && (
            <div className="flex items-center gap-1.5">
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
        </div>
      </div>

      {/* Bulk Action Bar */}
      {selectedUuids.size > 0 && (
        <div
          className="px-3 py-2.5 border-b space-y-2 shrink-0"
          style={{
            backgroundColor: 'var(--accent-soft)',
            borderColor: 'var(--border-color)',
          }}
        >
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="font-semibold tabular-nums" style={{ color: 'var(--accent)' }}>
              {t('bulk.selectedCount', { count: selectedUuids.size })}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => onSelectedUuidsChange(new Set(contacts.map((c) => c.uuid)))}
                className="text-[11px] font-semibold underline cursor-pointer"
                style={{ color: 'var(--accent)' }}
              >
                {t('bulk.selectAll')}
              </button>
              <button
                type="button"
                onClick={() => {
                  setSelectionMode(false);
                  onSelectedUuidsChange(new Set());
                }}
                className="text-[11px] font-semibold cursor-pointer hover:opacity-80"
                style={{ color: 'var(--text-secondary)' }}
              >
                {t('bulk.clear')}
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-1.5">
            <select
              value=""
              aria-label={t('bulk.moveFolder')}
              onChange={(e) => {
                const val = e.target.value;
                if (!val) return;
                void onBulkMoveFolder(selectedList, val === '__root__' ? null : val);
              }}
              className="px-2 py-1.5 rounded-lg border text-[11px] font-medium outline-none cursor-pointer"
              style={{
                backgroundColor: 'var(--bg-panel)',
                borderColor: 'var(--border-color)',
                color: 'var(--text-primary)',
              }}
            >
              <option value="">{t('bulk.moveFolder')}</option>
              <option value="__root__">{t('contact.noFolder')}</option>
              {folders.map((f) => (
                <option key={f.uuid} value={f.uuid}>
                  {f.name}
                </option>
              ))}
            </select>

            <select
              value=""
              aria-label={t('bulk.addTag')}
              onChange={(e) => {
                const val = e.target.value;
                if (!val) return;
                void onBulkAddTag(selectedList, val);
              }}
              className="px-2 py-1.5 rounded-lg border text-[11px] font-medium outline-none cursor-pointer"
              style={{
                backgroundColor: 'var(--bg-panel)',
                borderColor: 'var(--border-color)',
                color: 'var(--text-primary)',
              }}
            >
              <option value="">{t('bulk.addTag')}</option>
              {tags.map((tag) => (
                <option key={tag.uuid} value={tag.uuid}>
                  {formatTagName(tag)}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => void onBulkExportVcard(selectedList)}
              className="flex-1 px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold flex items-center justify-center gap-1.5 cursor-pointer hover:bg-[var(--bg-hover)]"
              style={{
                backgroundColor: 'var(--bg-panel)',
                borderColor: 'var(--border-color)',
                color: 'var(--text-primary)',
              }}
            >
              <Download className="w-3.5 h-3.5" />
              <span>{t('bulk.exportVcf')}</span>
            </button>
            <button
              type="button"
              onClick={() => setShowBulkDeleteConfirm(true)}
              className="px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold flex items-center justify-center gap-1.5 cursor-pointer hover:bg-[var(--danger-soft)]"
              style={{
                backgroundColor: 'var(--bg-panel)',
                borderColor: 'var(--border-color)',
                color: 'var(--danger)',
              }}
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>{t('bulk.delete')}</span>
            </button>
          </div>
        </div>
      )}

      {/* Contact List */}
      <div
        ref={listContainerRef}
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
                    showCheckboxes ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 w-0 group-hover:w-4 overflow-hidden'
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

      <ConfirmDialog
        open={showBulkDeleteConfirm}
        title={t('bulk.confirmDeleteTitle')}
        message={t('bulk.confirmDeleteMsg', { count: selectedUuids.size })}
        confirmLabel={t('confirm.delete')}
        cancelLabel={t('confirm.cancel')}
        onCancel={() => setShowBulkDeleteConfirm(false)}
        onConfirm={() => {
          setShowBulkDeleteConfirm(false);
          setSelectionMode(false);
          void onBulkDelete(selectedList);
        }}
      />
    </section>
  );
}
