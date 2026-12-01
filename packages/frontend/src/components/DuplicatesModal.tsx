import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Check, CheckCircle2, CopyCheck, GitMerge, X } from 'lucide-react';
import {
  type Contact,
  type ContactInput,
  type DuplicateGroup,
  type Folder,
  formatPhoneOnChange,
  isValidEmail,
  type Tag,
} from '@cardium/shared';
import { api } from '../api';
import { useI18n } from '../i18n/I18nContext';

interface DuplicatesModalProps {
  folders: Folder[];
  tags: Tag[];
  onClose: () => void;
  onMerged: (mergedCount: number, primaryUuid: string) => Promise<void>;
}

type MergeScalarField =
  | 'first_name'
  | 'middle_name'
  | 'last_name'
  | 'birthday'
  | 'email_private'
  | 'email_work'
  | 'phone_mobile'
  | 'phone_home'
  | 'phone_work'
  | 'street'
  | 'house_number'
  | 'postal_code'
  | 'city';

const MERGE_FIELDS: readonly MergeScalarField[] = [
  'first_name',
  'middle_name',
  'last_name',
  'birthday',
  'email_private',
  'email_work',
  'phone_mobile',
  'phone_home',
  'phone_work',
  'street',
  'house_number',
  'postal_code',
  'city',
];

function buildInitialMergedForm(contacts: Contact[], primaryUuid: string): ContactInput {
  const ordered = [
    ...contacts.filter((c) => c.uuid === primaryUuid),
    ...contacts.filter((c) => c.uuid !== primaryUuid),
  ];

  const firstNonEmpty = (getter: (c: Contact) => string): string => {
    for (const c of ordered) {
      const val = getter(c).trim();
      if (val) return val;
    }
    return '';
  };

  const uniqueNotes: string[] = [];
  for (const c of ordered) {
    const n = c.notes.trim();
    if (n && !uniqueNotes.includes(n)) uniqueNotes.push(n);
  }

  const allTagUuids = Array.from(new Set(ordered.flatMap((c) => c.tags.map((t) => t.uuid))));
  const folderUuid = ordered.find((c) => c.folder_uuid)?.folder_uuid ?? null;
  const photo = ordered.find((c) => c.photo)?.photo ?? '';

  return {
    first_name: firstNonEmpty((c) => c.first_name),
    middle_name: firstNonEmpty((c) => c.middle_name),
    last_name: firstNonEmpty((c) => c.last_name),
    birthday: firstNonEmpty((c) => c.birthday),
    email_private: firstNonEmpty((c) => c.email_private),
    email_work: firstNonEmpty((c) => c.email_work),
    phone_mobile: firstNonEmpty((c) => c.phone_mobile),
    phone_home: firstNonEmpty((c) => c.phone_home),
    phone_work: firstNonEmpty((c) => c.phone_work),
    street: firstNonEmpty((c) => c.street),
    house_number: firstNonEmpty((c) => c.house_number),
    postal_code: firstNonEmpty((c) => c.postal_code),
    city: firstNonEmpty((c) => c.city),
    notes: uniqueNotes.join('\n\n'),
    photo,
    folder_uuid: folderUuid,
    tag_uuids: allTagUuids,
  };
}

function getContactLabel(c: Contact, unnamed: string): string {
  return [c.first_name, c.middle_name, c.last_name].filter(Boolean).join(' ') || unnamed;
}

export function DuplicatesModal({ folders, tags, onClose, onMerged }: DuplicatesModalProps) {
  const { t, formatTagName } = useI18n();
  const [groups, setGroups] = useState<DuplicateGroup[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(null);
  const [primaryUuid, setPrimaryUuid] = useState<string>('');
  const [form, setForm] = useState<ContactInput | null>(null);
  const [isMerging, setIsMerging] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadGroups = async () => {
    setLoading(true);
    setError(null);
    try {
      const loaded = await api.getDuplicates();
      setGroups(loaded);
      if (loaded.length > 0) {
        setSelectedGroupId((prev) => (prev && loaded.some((g) => g.id === prev) ? prev : loaded[0].id));
      } else {
        setSelectedGroupId(null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadGroups();
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const activeGroup = useMemo(
    () => groups.find((g) => g.id === selectedGroupId) ?? groups[0] ?? null,
    [groups, selectedGroupId],
  );

  useEffect(() => {
    if (!activeGroup) {
      setPrimaryUuid('');
      setForm(null);
      return;
    }
    const defaultPrimary = activeGroup.contacts[0].uuid;
    setPrimaryUuid(defaultPrimary);
    setForm(buildInitialMergedForm(activeGroup.contacts, defaultPrimary));
    setError(null);
  }, [activeGroup]);

  const handlePrimaryChange = (nextPrimaryUuid: string) => {
    if (!activeGroup) return;
    setPrimaryUuid(nextPrimaryUuid);
    setForm(buildInitialMergedForm(activeGroup.contacts, nextPrimaryUuid));
  };

  const toggleTag = (tagUuid: string) => {
    setForm((prev) => {
      if (!prev) return prev;
      const current = prev.tag_uuids ?? [];
      const exists = current.includes(tagUuid);
      return {
        ...prev,
        tag_uuids: exists ? current.filter((id) => id !== tagUuid) : [...current, tagUuid],
      };
    });
  };

  const handleMerge = async () => {
    if (!activeGroup || !form || !primaryUuid) return;
    if (
      (form.email_private?.trim() && !isValidEmail(form.email_private)) ||
      (form.email_work?.trim() && !isValidEmail(form.email_work))
    ) {
      setError(t('contact.validation.emailInvalid'));
      return;
    }
    setError(null);
    setIsMerging(true);
    try {
      const duplicateUuids = activeGroup.contacts
        .map((c) => c.uuid)
        .filter((uuid) => uuid !== primaryUuid);
      await api.mergeContacts({
        primary_uuid: primaryUuid,
        duplicate_uuids: duplicateUuids,
        merged_input: form,
      });
      await onMerged(activeGroup.contacts.length, primaryUuid);
      await loadGroups();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setIsMerging(false);
    }
  };

  const distinctPhotos = useMemo(() => {
    if (!activeGroup) return [];
    return Array.from(new Set(activeGroup.contacts.map((c) => c.photo).filter(Boolean)));
  }, [activeGroup]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4"
      style={{ backgroundColor: 'var(--modal-backdrop)' }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="duplicates-modal-title"
        className="flex h-[46rem] max-h-[94vh] w-full max-w-5xl animate-modal-in flex-col overflow-hidden rounded-2xl border shadow-2xl"
        style={{
          backgroundColor: 'var(--bg-panel)',
          borderColor: 'var(--border-color)',
          color: 'var(--text-primary)',
        }}
      >
        {/* Header */}
        <div
          className="flex shrink-0 items-center justify-between gap-3 border-b px-5 py-4"
          style={{ borderColor: 'var(--border-color)' }}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <CopyCheck className="h-5 w-5 shrink-0" style={{ color: 'var(--accent)' }} />
            <div className="min-w-0">
              <h2 id="duplicates-modal-title" className="text-base sm:text-lg font-semibold tracking-tight truncate">
                {t('duplicates.title')}
              </h2>
              <p className="text-xs truncate" style={{ color: 'var(--text-muted)' }}>
                {t('duplicates.subtitle')}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('settings.close')}
            className="rounded-lg p-1.5 text-white transition-opacity hover:opacity-85 cursor-pointer shrink-0"
            style={{ backgroundColor: 'var(--danger)' }}
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        {loading ? (
          <div className="flex-1 flex items-center justify-center text-sm" style={{ color: 'var(--text-muted)' }}>
            ...
          </div>
        ) : groups.length === 0 ? (
          <div className="flex-1 flex flex-col items-center justify-center gap-3 p-8 text-center">
            <CheckCircle2 className="h-10 w-10" style={{ color: 'var(--success)' }} />
            <div className="text-sm font-semibold">{t('duplicates.noDuplicates')}</div>
          </div>
        ) : (
          <div className="flex min-h-0 flex-1 flex-col md:flex-row">
            {/* Group List */}
            <aside
              className="flex md:w-72 shrink-0 flex-col border-b md:border-b-0 md:border-r max-h-44 md:max-h-none overflow-y-auto"
              style={{ backgroundColor: 'var(--bg-sidebar)', borderColor: 'var(--border-color)' }}
            >
              <div
                className="px-4 py-2.5 text-xs font-semibold border-b shrink-0"
                style={{ color: 'var(--text-muted)', borderColor: 'var(--border-color)' }}
              >
                {groups.length === 1
                  ? t('duplicates.groupsCountOne')
                  : t('duplicates.groupsCount', { count: groups.length })}
              </div>
              <div className="divide-y" style={{ borderColor: 'var(--border-color)' }}>
                {groups.map((group) => {
                  const isActive = activeGroup?.id === group.id;
                  const title = getContactLabel(group.contacts[0], t('list.unnamed'));
                  return (
                    <button
                      key={group.id}
                      type="button"
                      onClick={() => setSelectedGroupId(group.id)}
                      className="w-full px-3.5 py-3 text-left transition-colors cursor-pointer hover:bg-[var(--bg-hover)] space-y-1.5"
                      style={{
                        backgroundColor: isActive ? 'var(--accent-soft)' : undefined,
                      }}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className="text-sm font-semibold truncate"
                          style={{ color: isActive ? 'var(--accent)' : 'var(--text-primary)' }}
                        >
                          {title}
                        </span>
                        <span
                          className="text-[11px] font-semibold px-1.5 py-0.5 rounded-md tabular-nums shrink-0"
                          style={{ backgroundColor: 'var(--bg-panel)', color: 'var(--text-secondary)' }}
                        >
                          ×{group.contacts.length}
                        </span>
                      </div>
                      <div className="flex flex-wrap gap-1">
                        {group.reasons.map((reason) => (
                          <span
                            key={reason}
                            className="text-[10px] font-semibold px-1.5 py-0.5 rounded"
                            style={{ backgroundColor: 'var(--bg-panel)', color: 'var(--text-muted)' }}
                          >
                            {t(`duplicates.reasons.${reason}`)}
                          </span>
                        ))}
                      </div>
                    </button>
                  );
                })}
              </div>
            </aside>

            {/* Merge Editor */}
            {activeGroup && form && (
              <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
                {error && (
                  <div
                    className="flex items-center gap-2 rounded-xl px-3.5 py-2.5 text-xs font-medium"
                    style={{ backgroundColor: 'var(--danger-soft)', color: 'var(--danger)' }}
                  >
                    <AlertTriangle className="h-4 w-4 shrink-0" />
                    <span>{error}</span>
                  </div>
                )}

                {/* Contacts in Group (pick primary) */}
                <div className="space-y-2">
                  <div className="text-xs font-semibold uppercase tracking-wide" style={{ color: 'var(--text-muted)' }}>
                    {t('duplicates.primaryLabel')}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {activeGroup.contacts.map((c) => {
                      const isPrimary = c.uuid === primaryUuid;
                      const label = getContactLabel(c, t('list.unnamed'));
                      const subtitle =
                        c.email_private || c.email_work || c.phone_mobile || c.phone_home || c.phone_work || c.city;
                      return (
                        <button
                          key={c.uuid}
                          type="button"
                          onClick={() => handlePrimaryChange(c.uuid)}
                          className="flex items-center gap-2.5 rounded-xl border p-2.5 text-left cursor-pointer transition-colors"
                          style={{
                            backgroundColor: isPrimary ? 'var(--accent-soft)' : 'var(--bg-subtle)',
                            borderColor: isPrimary ? 'var(--accent)' : 'var(--border-color)',
                          }}
                        >
                          {c.photo ? (
                            <img src={c.photo} alt="" className="w-8 h-8 rounded-full object-cover shrink-0" />
                          ) : (
                            <div
                              className="w-8 h-8 rounded-full flex items-center justify-center text-xs font-semibold shrink-0"
                              style={{ backgroundColor: 'var(--bg-panel)', color: 'var(--accent)' }}
                            >
                              {((c.first_name[0] ?? '') + (c.last_name[0] ?? '')).toUpperCase() || '?'}
                            </div>
                          )}
                          <div className="min-w-0 flex-1">
                            <div className="text-xs font-semibold truncate">{label}</div>
                            {subtitle && (
                              <div className="text-[11px] truncate" style={{ color: 'var(--text-muted)' }}>
                                {subtitle}
                              </div>
                            )}
                          </div>
                          {isPrimary && <Check className="w-4 h-4 shrink-0" style={{ color: 'var(--accent)' }} />}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Merged Preview Fields */}
                <div
                  className="rounded-xl border p-4 space-y-3.5"
                  style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-color)' }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-xs font-semibold uppercase tracking-wide" style={{ color: 'var(--text-muted)' }}>
                      {t('duplicates.mergedPreview')}
                    </h3>
                    <button
                      type="button"
                      disabled={isMerging}
                      onClick={() => void handleMerge()}
                      className="px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                      style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-contrast)' }}
                    >
                      <GitMerge className="w-3.5 h-3.5" />
                      <span>{isMerging ? t('duplicates.merging') : t('duplicates.mergeButton')}</span>
                    </button>
                  </div>

                  {/* Photo chooser if multiple photos exist */}
                  {distinctPhotos.length > 0 && (
                    <div className="flex items-center gap-2.5 flex-wrap">
                      {distinctPhotos.map((photo, idx) => {
                        const selected = form.photo === photo;
                        return (
                          <button
                            key={idx}
                            type="button"
                            onClick={() => setForm({ ...form, photo })}
                            className="rounded-full p-0.5 border-2 cursor-pointer"
                            style={{ borderColor: selected ? 'var(--accent)' : 'transparent' }}
                          >
                            <img src={photo} alt="" className="w-11 h-11 rounded-full object-cover" />
                          </button>
                        );
                      })}
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {MERGE_FIELDS.map((field) => {
                      const candidates = Array.from(
                        new Set(activeGroup.contacts.map((c) => c[field].trim()).filter(Boolean)),
                      );
                      const isPhoneField =
                        field === 'phone_mobile' || field === 'phone_home' || field === 'phone_work';
                      const isEmailField = field === 'email_private' || field === 'email_work';
                      const emailInvalid =
                        isEmailField && Boolean(form[field]?.trim()) && !isValidEmail(form[field] ?? '');

                      return (
                        <div key={field} className="space-y-1">
                          <label className="block text-[11px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
                            {t(`contact.fields.${field}`)}
                          </label>
                          <input
                            type={field === 'birthday' ? 'date' : isPhoneField ? 'tel' : isEmailField ? 'email' : 'text'}
                            value={form[field] ?? ''}
                            onChange={(e) => {
                              const nextVal = isPhoneField
                                ? formatPhoneOnChange(form[field] ?? '', e.target.value)
                                : e.target.value;
                              setForm({ ...form, [field]: nextVal });
                            }}
                            aria-invalid={emailInvalid}
                            className="w-full px-2.5 py-1.5 rounded-lg border text-xs outline-none focus:border-[var(--accent)]"
                            style={{
                              backgroundColor: 'var(--bg-panel)',
                              borderColor: emailInvalid ? 'var(--danger)' : 'var(--border-color)',
                            }}
                          />
                          {candidates.length > 1 && (
                            <div className="flex flex-wrap gap-1 pt-0.5">
                              {candidates.map((cand) => (
                                <button
                                  key={cand}
                                  type="button"
                                  onClick={() => setForm({ ...form, [field]: cand })}
                                  className="px-2 py-0.5 rounded-md border text-[11px] cursor-pointer transition-colors"
                                  style={{
                                    backgroundColor:
                                      form[field] === cand ? 'var(--accent-soft)' : 'var(--bg-panel)',
                                    borderColor:
                                      form[field] === cand ? 'var(--accent)' : 'var(--border-color)',
                                    color:
                                      form[field] === cand ? 'var(--accent)' : 'var(--text-secondary)',
                                  }}
                                >
                                  {cand}
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  {/* Folder & Tags */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                    <div>
                      <label className="block text-[11px] font-semibold mb-1" style={{ color: 'var(--text-secondary)' }}>
                        {t('contact.folder')}
                      </label>
                      <select
                        value={form.folder_uuid ?? ''}
                        onChange={(e) => setForm({ ...form, folder_uuid: e.target.value || null })}
                        className="w-full px-2.5 py-1.5 rounded-lg border text-xs outline-none cursor-pointer"
                        style={{
                          backgroundColor: 'var(--bg-panel)',
                          borderColor: 'var(--border-color)',
                          color: 'var(--text-primary)',
                        }}
                      >
                        <option value="">{t('contact.noFolder')}</option>
                        {folders.map((f) => (
                          <option key={f.uuid} value={f.uuid}>
                            {f.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold mb-1" style={{ color: 'var(--text-secondary)' }}>
                        {t('contact.sections.tags')}
                      </label>
                      <div className="flex flex-wrap gap-1.5">
                        {tags.map((tag) => {
                          const selected = (form.tag_uuids ?? []).includes(tag.uuid);
                          return (
                            <button
                              key={tag.uuid}
                              type="button"
                              onClick={() => toggleTag(tag.uuid)}
                              className="px-2 py-1 rounded-lg border text-[11px] font-medium flex items-center gap-1.5 cursor-pointer"
                              style={{
                                backgroundColor: selected ? 'var(--accent-soft)' : 'var(--bg-panel)',
                                borderColor: selected ? 'var(--accent)' : 'var(--border-color)',
                              }}
                            >
                              <span className="w-2 h-2 rounded-full" style={{ backgroundColor: tag.color }} />
                              <span>{formatTagName(tag)}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>

                  {/* Notes */}
                  <div>
                    <label className="block text-[11px] font-semibold mb-1" style={{ color: 'var(--text-secondary)' }}>
                      {t('contact.sections.notes')}
                    </label>
                    <textarea
                      rows={3}
                      value={form.notes ?? ''}
                      onChange={(e) => setForm({ ...form, notes: e.target.value })}
                      className="w-full px-2.5 py-1.5 rounded-lg border text-xs outline-none focus:border-[var(--accent)]"
                      style={{ backgroundColor: 'var(--bg-panel)', borderColor: 'var(--border-color)' }}
                    />
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
