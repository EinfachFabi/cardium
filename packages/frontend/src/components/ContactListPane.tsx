import {
  ArrowDownAZ,
  ArrowUpAZ,
  Cake,
  MapPin,
  Phone,
  Plus,
  Search,
  X,
} from 'lucide-react';
import type { Contact, ContactSortField, SortDirection } from '@cardium/shared';
import { useI18n } from '../i18n/I18nContext';

interface ContactListPaneProps {
  contacts: Contact[];
  selectedUuid: string | null;
  activeFilterLabel: string;
  search: string;
  sortBy: ContactSortField;
  sortDir: SortDirection;
  onNewContact: () => void;
  onSearchChange: (val: string) => void;
  onSortByChange: (field: ContactSortField) => void;
  onSortDirToggle: () => void;
  onSelectContact: (uuid: string) => void;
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
  selectedUuid,
  activeFilterLabel,
  search,
  sortBy,
  sortDir,
  onNewContact,
  onSearchChange,
  onSortByChange,
  onSortDirToggle,
  onSelectContact,
}: ContactListPaneProps) {
  const { t, formatTagName } = useI18n();

  const sortFields: ContactSortField[] = ['last_name', 'first_name', 'city', 'birthday', 'updated_at'];

  return (
    <section
      className="w-88 shrink-0 flex flex-col border-r"
      style={{
        backgroundColor: 'var(--bg-panel)',
        borderColor: 'var(--border-color)',
      }}
    >
      {/* Aligned Top Header Bar with New Contact Button */}
      <div
        className="h-15 px-3.5 flex items-center justify-between gap-2 border-b shrink-0"
        style={{
          backgroundColor: 'var(--bg-subtle)',
          borderColor: 'var(--border-color)',
        }}
      >
        <div className="font-semibold text-sm truncate" style={{ color: 'var(--text-primary)' }}>
          {activeFilterLabel}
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
          <span className="truncate font-medium tabular-nums" style={{ color: 'var(--text-muted)' }}>
            {contacts.length === 1
              ? t('toolbar.contactsCountOne')
              : t('toolbar.contactsCount', { count: contacts.length })}
          </span>

          <div className="flex items-center gap-1.5">
            <select
              aria-label={t('toolbar.sortBy')}
              value={sortBy}
              onChange={(e) => onSortByChange(e.target.value as ContactSortField)}
              className="px-2.5 py-1.5 rounded-lg border text-xs font-medium outline-none cursor-pointer"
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
        </div>
      </div>

      {/* Contact List */}
      <div className="flex-1 overflow-y-auto divide-y" style={{ borderColor: 'var(--border-color)' }}>
        {contacts.length === 0 ? (
          <div className="p-8 text-center space-y-1.5">
            <div className="font-semibold text-sm" style={{ color: 'var(--text-secondary)' }}>
              {t('list.emptyTitle')}
            </div>
            <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
              {search ? t('list.emptySearchHint') : t('list.emptyInitialHint')}
            </p>
          </div>
        ) : (
          contacts.map((contact) => {
            const isSelected = contact.uuid === selectedUuid;
            const primaryPhone = contact.phone_mobile || contact.phone_home || contact.phone_work;

            return (
              <button
                key={contact.uuid}
                type="button"
                draggable
                onDragStart={(e) => {
                  e.dataTransfer.setData('application/x-cardium-contact', contact.uuid);
                  e.dataTransfer.effectAllowed = 'move';
                }}
                onClick={() => onSelectContact(contact.uuid)}
                className="w-full px-3.5 py-3 text-left flex items-start gap-3 cursor-pointer transition-colors border-l-3 hover:bg-[var(--bg-hover)]"
                style={{
                  backgroundColor: isSelected ? 'var(--bg-active)' : undefined,
                  borderLeftColor: isSelected ? 'var(--accent)' : 'transparent',
                  borderBottomColor: 'var(--border-color)',
                }}
              >
                <div
                  className="w-9 h-9 rounded-full flex items-center justify-center text-xs font-semibold shrink-0 mt-0.5"
                  style={{
                    backgroundColor: 'var(--accent-soft)',
                    color: 'var(--accent)',
                  }}
                >
                  {getInitials(contact)}
                </div>

                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-sm truncate">
                      {formatDisplayName(contact, sortBy, t('list.unnamed'))}
                    </span>
                    {contact.birthday && (
                      <span
                        className="flex items-center gap-1 text-[11px] tabular-nums shrink-0"
                        style={{ color: 'var(--text-muted)' }}
                        title={contact.birthday}
                      >
                        <Cake className="w-3 h-3" />
                        <span>{contact.birthday.replace(/^--/, '')}</span>
                      </span>
                    )}
                  </div>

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
                    {contact.city && (
                      <span className="flex items-center gap-1 truncate">
                        <MapPin className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">{contact.city}</span>
                      </span>
                    )}
                  </div>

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
              </button>
            );
          })
        )}
      </div>
    </section>
  );
}
