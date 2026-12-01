import { type ChangeEvent, type FormEvent, type KeyboardEvent as ReactKeyboardEvent, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Building2,
  Cake,
  Camera,
  Check,
  Copy,
  Download,
  Edit3,
  Folder as FolderIcon,
  History,
  Home,
  Mail,
  MapPin,
  Phone,
  Save,
  Smartphone,
  StickyNote,
  Tag as TagIcon,
  Trash2,
  User,
  X,
} from 'lucide-react';
import {
  type Contact,
  type ContactAuditEntry,
  type ContactInput,
  type Folder,
  formatPhoneOnChange,
  isValidEmail,
  type Tag,
  toTelHref,
} from '@cardium/shared';
import { api } from '../api';
import { useI18n } from '../i18n/I18nContext';
import { resizeImageFileToDataUrl } from '../utils/avatar';
import { ConfirmDialog } from './ConfirmDialog';

interface ContactDetailPaneProps {
  mode: 'view' | 'edit' | 'create';
  contact: Contact | null;
  history: ContactAuditEntry[];
  folders: Folder[];
  tags: Tag[];
  defaultFolderUuid: string | null;
  defaultTagUuid: string | null;
  hiddenOnMobile?: boolean;
  onMobileBack?: () => void;
  onStartEdit: () => void;
  onCancelEdit: () => void;
  onSave: (input: ContactInput) => Promise<void>;
  onDelete: (contact: Contact) => Promise<void>;
  onDeleteHistoryEntry?: (contactUuid: string, entryUuid: string) => Promise<void>;
  onClearContactHistory?: (contactUuid: string) => Promise<void>;
}

const EMPTY_FORM: ContactInput = {
  first_name: '',
  middle_name: '',
  last_name: '',
  birthday: '',
  email_private: '',
  email_work: '',
  phone_mobile: '',
  phone_home: '',
  phone_work: '',
  street: '',
  house_number: '',
  postal_code: '',
  city: '',
  notes: '',
  photo: '',
  tag_uuids: [],
  folder_uuid: null,
};

function calculateAge(birthday: string): number | null {
  const match = birthday.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]) - 1;
  const day = Number(match[3]);
  const now = new Date();
  let age = now.getFullYear() - year;
  const m = now.getMonth() - month;
  if (m < 0 || (m === 0 && now.getDate() < day)) age--;
  return age >= 0 && age < 150 ? age : null;
}

function buildFolderOptions(folders: Folder[]): { uuid: string; label: string }[] {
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

export function ContactDetailPane({
  mode,
  contact,
  history,
  folders,
  tags,
  defaultFolderUuid,
  defaultTagUuid,
  hiddenOnMobile = false,
  onMobileBack,
  onStartEdit,
  onCancelEdit,
  onSave,
  onDelete,
  onDeleteHistoryEntry,
  onClearContactHistory,
}: ContactDetailPaneProps) {
  const { t, language, formatTagName } = useI18n();
  const [form, setForm] = useState<ContactInput>(EMPTY_FORM);
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [showClearHistoryConfirm, setShowClearHistoryConfirm] = useState(false);
  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const formRef = useRef<HTMLFormElement | null>(null);

  const folderOptions = useMemo(() => buildFolderOptions(folders), [folders]);
  const folderByUuid = useMemo(() => new Map(folders.map((f) => [f.uuid, f])), [folders]);

  useEffect(() => {
    setError(null);
    if (mode === 'create') {
      setForm({
        ...EMPTY_FORM,
        folder_uuid: defaultFolderUuid ?? null,
        tag_uuids: defaultTagUuid ? [defaultTagUuid] : [],
      });
    } else if (contact) {
      setForm({
        first_name: contact.first_name,
        middle_name: contact.middle_name,
        last_name: contact.last_name,
        birthday: contact.birthday,
        email_private: contact.email_private,
        email_work: contact.email_work,
        phone_mobile: contact.phone_mobile,
        phone_home: contact.phone_home,
        phone_work: contact.phone_work,
        street: contact.street,
        house_number: contact.house_number,
        postal_code: contact.postal_code,
        city: contact.city,
        notes: contact.notes,
        photo: contact.photo,
        folder_uuid: contact.folder_uuid ?? null,
        tag_uuids: contact.tags.map((tag) => tag.uuid),
      });
    }
  }, [mode, contact, defaultFolderUuid, defaultTagUuid]);

  const handlePhotoSelect = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const dataUrl = await resizeImageFileToDataUrl(file, 256);
      setForm((prev) => ({ ...prev, photo: dataUrl }));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleFormKeyDown = (e: ReactKeyboardEvent<HTMLFormElement>) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      formRef.current?.requestSubmit();
    }
  };

  const copyToClipboard = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1500);
    } catch {
      // ignore clipboard restrictions
    }
  };

  const toggleFormTag = (tagUuid: string) => {
    setForm((prev) => {
      const current = prev.tag_uuids ?? [];
      const exists = current.includes(tagUuid);
      return {
        ...prev,
        tag_uuids: exists ? current.filter((id) => id !== tagUuid) : [...current, tagUuid],
      };
    });
  };

  const handlePhoneInputChange = (
    field: 'phone_mobile' | 'phone_home' | 'phone_work',
    e: ChangeEvent<HTMLInputElement>,
  ) => {
    const inputEl = e.target;
    const rawNext = inputEl.value;
    const prevValue = form[field] ?? '';
    const caretPos = inputEl.selectionStart ?? rawNext.length;
    const isAtEnd = caretPos >= rawNext.length;
    const isInserting = rawNext.length > prevValue.length;
    const tokensBeforeCaret = (rawNext.slice(0, caretPos).match(/[+\d]/g) ?? []).length;

    const formatted = formatPhoneOnChange(prevValue, rawNext);
    setForm((prev) => ({ ...prev, [field]: formatted }));

    window.requestAnimationFrame(() => {
      if (document.activeElement !== inputEl) return;
      if (isAtEnd && isInserting) {
        inputEl.setSelectionRange(formatted.length, formatted.length);
        return;
      }
      let seen = 0;
      let nextPos = formatted.length;
      for (let i = 0; i < formatted.length; i++) {
        if (formatted[i] === '+' || (formatted[i] >= '0' && formatted[i] <= '9')) {
          seen++;
        }
        if (seen >= tokensBeforeCaret) {
          nextPos = i + 1;
          break;
        }
      }
      if (tokensBeforeCaret === 0) nextPos = 0;
      inputEl.setSelectionRange(nextPos, nextPos);
    });
  };

  const privateEmailInvalid = Boolean(form.email_private?.trim()) && !isValidEmail(form.email_private ?? '');
  const workEmailInvalid = Boolean(form.email_work?.trim()) && !isValidEmail(form.email_work ?? '');

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!form.first_name.trim() && !form.last_name.trim()) {
      setError(t('contact.validation.nameRequired'));
      return;
    }
    if (privateEmailInvalid || workEmailInvalid) {
      setError(t('contact.validation.emailInvalid'));
      return;
    }

    setError(null);
    setIsSaving(true);
    try {
      await onSave(form);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setIsSaving(false);
    }
  };

  const formatTimestamp = (iso: string): string => {
    try {
      return new Intl.DateTimeFormat(language === 'de' ? 'de-DE' : 'en-US', {
        dateStyle: 'medium',
        timeStyle: 'short',
      }).format(new Date(iso));
    } catch {
      return iso;
    }
  };

  if (mode === 'view' && !contact) {
    return (
      <main
        className={`${hiddenOnMobile ? 'hidden md:flex' : 'flex'} flex-1 flex-col`}
        style={{ backgroundColor: 'var(--bg-app)' }}
      >
        {onMobileBack && (
          <div
            className="md:hidden h-14 px-4 flex items-center border-b shrink-0"
            style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-color)' }}
          >
            <button
              type="button"
              onClick={onMobileBack}
              className="flex items-center gap-1.5 text-sm font-semibold cursor-pointer"
              style={{ color: 'var(--accent)' }}
            >
              <ArrowLeft className="w-4 h-4" />
              <span>{t('mobile.backToList')}</span>
            </button>
          </div>
        )}
        <div className="flex-1 flex items-center justify-center p-8">
          <div className="text-center max-w-sm space-y-2.5">
            <div
              className="w-14 h-14 rounded-2xl mx-auto flex items-center justify-center"
              style={{ backgroundColor: 'var(--bg-sidebar)', color: 'var(--text-muted)' }}
            >
              <User className="w-7 h-7" />
            </div>
            <h2 className="text-base font-semibold" style={{ color: 'var(--text-secondary)' }}>
              {t('contact.noSelectionTitle')}
            </h2>
            <p className="text-sm" style={{ color: 'var(--text-muted)' }}>
              {t('contact.noSelectionHint')}
            </p>
          </div>
        </div>
      </main>
    );
  }

  if (mode === 'create' || mode === 'edit') {
    const formInitials =
      ((form.first_name.trim()[0] ?? '') + (form.last_name.trim()[0] ?? '')).toUpperCase() || '?';

    return (
      <main
        className={`${hiddenOnMobile ? 'hidden md:block' : 'block'} flex-1 overflow-y-auto`}
        style={{ backgroundColor: 'var(--bg-app)' }}
      >
        <form
          ref={formRef}
          noValidate
          onSubmit={handleSubmit}
          onKeyDown={handleFormKeyDown}
          className="max-w-3xl mx-auto p-4 sm:p-6 space-y-5"
        >
          <div
            className="flex flex-wrap items-center justify-between gap-2 pb-4 border-b"
            style={{ borderColor: 'var(--border-color)' }}
          >
            <div className="flex items-center gap-2">
              {onMobileBack && (
                <button
                  type="button"
                  onClick={onCancelEdit}
                  className="md:hidden p-1.5 -ml-1 rounded-lg cursor-pointer hover:bg-[var(--bg-hover)]"
                  style={{ color: 'var(--text-secondary)' }}
                  aria-label={t('mobile.backToList')}
                >
                  <ArrowLeft className="w-5 h-5" />
                </button>
              )}
              <h1 className="text-lg font-semibold">
                {mode === 'create' ? t('contact.createTitle') : t('contact.editTitle')}
              </h1>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onCancelEdit}
                className="px-3.5 py-2 rounded-xl border text-xs font-semibold flex items-center gap-1.5 cursor-pointer hover:bg-[var(--bg-hover)]"
                style={{
                  backgroundColor: 'var(--bg-panel)',
                  borderColor: 'var(--border-color)',
                  color: 'var(--text-secondary)',
                }}
              >
                <X className="w-4 h-4" />
                {t('contact.cancel')}
              </button>
              <button
                type="submit"
                disabled={isSaving}
                title="Ctrl+Enter"
                className="px-4 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                style={{
                  backgroundColor: 'var(--accent)',
                  color: 'var(--accent-contrast)',
                }}
              >
                <Save className="w-4 h-4" />
                {isSaving ? t('contact.saving') : t('contact.save')}
              </button>
            </div>
          </div>

          {error && (
            <div
              className="p-3.5 rounded-xl border text-xs font-medium"
              style={{
                backgroundColor: 'var(--danger-soft)',
                borderColor: 'var(--danger)',
                color: 'var(--danger)',
              }}
            >
              {error}
            </div>
          )}

          {/* Person */}
          <div
            className="p-5 rounded-xl border space-y-3.5"
            style={{ backgroundColor: 'var(--bg-panel)', borderColor: 'var(--border-color)' }}
          >
            <h2
              className="text-xs font-semibold uppercase tracking-wider flex items-center gap-1.5"
              style={{ color: 'var(--text-muted)' }}
            >
              <User className="w-4 h-4" />
              {t('contact.sections.person')}
            </h2>

            {/* Avatar upload */}
            <div className="flex flex-wrap items-center gap-4 pb-1">
              {form.photo ? (
                <img
                  src={form.photo}
                  alt=""
                  className="w-16 h-16 rounded-full object-cover border shrink-0"
                  style={{ borderColor: 'var(--border-color)' }}
                />
              ) : (
                <div
                  className="w-16 h-16 rounded-full flex items-center justify-center text-lg font-semibold shrink-0"
                  style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
                >
                  {formInitials}
                </div>
              )}
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    ref={photoInputRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => void handlePhotoSelect(e)}
                  />
                  <button
                    type="button"
                    onClick={() => photoInputRef.current?.click()}
                    className="px-3 py-1.5 rounded-xl border text-xs font-semibold flex items-center gap-1.5 cursor-pointer hover:bg-[var(--bg-hover)]"
                    style={{
                      backgroundColor: 'var(--bg-subtle)',
                      borderColor: 'var(--border-color)',
                      color: 'var(--text-primary)',
                    }}
                  >
                    <Camera className="w-3.5 h-3.5" />
                    <span>{form.photo ? t('contact.photo.change') : t('contact.photo.upload')}</span>
                  </button>
                  {form.photo && (
                    <button
                      type="button"
                      onClick={() => setForm((prev) => ({ ...prev, photo: '' }))}
                      className="px-3 py-1.5 rounded-xl border text-xs font-semibold cursor-pointer hover:bg-[var(--danger-soft)]"
                      style={{
                        backgroundColor: 'var(--bg-subtle)',
                        borderColor: 'var(--border-color)',
                        color: 'var(--danger)',
                      }}
                    >
                      {t('contact.photo.remove')}
                    </button>
                  )}
                </div>
                <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  {t('contact.photo.hint')}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
              <div>
                <label className="block text-xs font-semibold mb-1.5">{t('contact.fields.first_name')}</label>
                <input
                  type="text"
                  value={form.first_name}
                  onChange={(e) => setForm({ ...form, first_name: e.target.value })}
                  placeholder={t('contact.placeholders.first_name')}
                  className="w-full px-3 py-2 rounded-xl border text-sm outline-none focus:border-[var(--accent)]"
                  style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-color)' }}
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1.5">{t('contact.fields.middle_name')}</label>
                <input
                  type="text"
                  value={form.middle_name ?? ''}
                  onChange={(e) => setForm({ ...form, middle_name: e.target.value })}
                  placeholder={t('contact.placeholders.middle_name')}
                  className="w-full px-3 py-2 rounded-xl border text-sm outline-none focus:border-[var(--accent)]"
                  style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-color)' }}
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1.5">{t('contact.fields.last_name')}</label>
                <input
                  type="text"
                  value={form.last_name}
                  onChange={(e) => setForm({ ...form, last_name: e.target.value })}
                  placeholder={t('contact.placeholders.last_name')}
                  className="w-full px-3 py-2 rounded-xl border text-sm outline-none focus:border-[var(--accent)]"
                  style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-color)' }}
                />
              </div>
            </div>

            <div className="max-w-xs">
              <label className="block text-xs font-semibold mb-1.5">{t('contact.fields.birthday')}</label>
              <input
                type="date"
                value={/^\d{4}-\d{2}-\d{2}$/.test(form.birthday ?? '') ? form.birthday : ''}
                onChange={(e) => setForm({ ...form, birthday: e.target.value })}
                className="w-full px-3 py-2 rounded-xl border text-sm outline-none focus:border-[var(--accent)]"
                style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-color)' }}
              />
            </div>
          </div>

          {/* Emails */}
          <div
            className="p-5 rounded-xl border space-y-3.5"
            style={{ backgroundColor: 'var(--bg-panel)', borderColor: 'var(--border-color)' }}
          >
            <h2
              className="text-xs font-semibold uppercase tracking-wider flex items-center gap-1.5"
              style={{ color: 'var(--text-muted)' }}
            >
              <Mail className="w-4 h-4" />
              {t('contact.sections.emails')}
            </h2>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label className="block text-xs font-semibold mb-1.5">{t('contact.fields.email_private')}</label>
                <input
                  type="email"
                  value={form.email_private ?? ''}
                  onChange={(e) => setForm({ ...form, email_private: e.target.value })}
                  placeholder={t('contact.placeholders.email_private')}
                  aria-invalid={privateEmailInvalid}
                  className="w-full px-3 py-2 rounded-xl border text-sm outline-none focus:border-[var(--accent)]"
                  style={{
                    backgroundColor: 'var(--bg-subtle)',
                    borderColor: privateEmailInvalid ? 'var(--danger)' : 'var(--border-color)',
                  }}
                />
                {privateEmailInvalid && (
                  <p className="mt-1 text-[11px] font-medium" style={{ color: 'var(--danger)' }}>
                    {t('contact.validation.emailInvalid')}
                  </p>
                )}
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1.5">{t('contact.fields.email_work')}</label>
                <input
                  type="email"
                  value={form.email_work ?? ''}
                  onChange={(e) => setForm({ ...form, email_work: e.target.value })}
                  placeholder={t('contact.placeholders.email_work')}
                  aria-invalid={workEmailInvalid}
                  className="w-full px-3 py-2 rounded-xl border text-sm outline-none focus:border-[var(--accent)]"
                  style={{
                    backgroundColor: 'var(--bg-subtle)',
                    borderColor: workEmailInvalid ? 'var(--danger)' : 'var(--border-color)',
                  }}
                />
                {workEmailInvalid && (
                  <p className="mt-1 text-[11px] font-medium" style={{ color: 'var(--danger)' }}>
                    {t('contact.validation.emailInvalid')}
                  </p>
                )}
              </div>
            </div>
          </div>

          {/* Phones */}
          <div
            className="p-5 rounded-xl border space-y-3.5"
            style={{ backgroundColor: 'var(--bg-panel)', borderColor: 'var(--border-color)' }}
          >
            <h2
              className="text-xs font-semibold uppercase tracking-wider flex items-center gap-1.5"
              style={{ color: 'var(--text-muted)' }}
            >
              <Phone className="w-4 h-4" />
              {t('contact.sections.phones')}
            </h2>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
              <div>
                <label className="block text-xs font-semibold mb-1.5">{t('contact.fields.phone_mobile')}</label>
                <input
                  type="tel"
                  value={form.phone_mobile ?? ''}
                  onChange={(e) => handlePhoneInputChange('phone_mobile', e)}
                  placeholder={t('contact.placeholders.phone_mobile')}
                  className="w-full px-3 py-2 rounded-xl border text-sm outline-none focus:border-[var(--accent)]"
                  style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-color)' }}
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1.5">{t('contact.fields.phone_home')}</label>
                <input
                  type="tel"
                  value={form.phone_home ?? ''}
                  onChange={(e) => handlePhoneInputChange('phone_home', e)}
                  placeholder={t('contact.placeholders.phone_home')}
                  className="w-full px-3 py-2 rounded-xl border text-sm outline-none focus:border-[var(--accent)]"
                  style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-color)' }}
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1.5">{t('contact.fields.phone_work')}</label>
                <input
                  type="tel"
                  value={form.phone_work ?? ''}
                  onChange={(e) => handlePhoneInputChange('phone_work', e)}
                  placeholder={t('contact.placeholders.phone_work')}
                  className="w-full px-3 py-2 rounded-xl border text-sm outline-none focus:border-[var(--accent)]"
                  style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-color)' }}
                />
              </div>
            </div>
          </div>

          {/* Address */}
          <div
            className="p-5 rounded-xl border space-y-3.5"
            style={{ backgroundColor: 'var(--bg-panel)', borderColor: 'var(--border-color)' }}
          >
            <h2
              className="text-xs font-semibold uppercase tracking-wider flex items-center gap-1.5"
              style={{ color: 'var(--text-muted)' }}
            >
              <MapPin className="w-4 h-4" />
              {t('contact.sections.address')}
            </h2>

            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3.5">
              <div className="sm:col-span-3">
                <label className="block text-xs font-semibold mb-1.5">{t('contact.fields.street')}</label>
                <input
                  type="text"
                  value={form.street ?? ''}
                  onChange={(e) => setForm({ ...form, street: e.target.value })}
                  placeholder={t('contact.placeholders.street')}
                  className="w-full px-3 py-2 rounded-xl border text-sm outline-none focus:border-[var(--accent)]"
                  style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-color)' }}
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1.5">{t('contact.fields.house_number')}</label>
                <input
                  type="text"
                  value={form.house_number ?? ''}
                  onChange={(e) => setForm({ ...form, house_number: e.target.value })}
                  placeholder={t('contact.placeholders.house_number')}
                  className="w-full px-3 py-2 rounded-xl border text-sm outline-none focus:border-[var(--accent)]"
                  style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-color)' }}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3.5">
              <div>
                <label className="block text-xs font-semibold mb-1.5">{t('contact.fields.postal_code')}</label>
                <input
                  type="text"
                  value={form.postal_code ?? ''}
                  onChange={(e) => setForm({ ...form, postal_code: e.target.value })}
                  placeholder={t('contact.placeholders.postal_code')}
                  className="w-full px-3 py-2 rounded-xl border text-sm outline-none focus:border-[var(--accent)]"
                  style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-color)' }}
                />
              </div>
              <div className="sm:col-span-3">
                <label className="block text-xs font-semibold mb-1.5">{t('contact.fields.city')}</label>
                <input
                  type="text"
                  value={form.city ?? ''}
                  onChange={(e) => setForm({ ...form, city: e.target.value })}
                  placeholder={t('contact.placeholders.city')}
                  className="w-full px-3 py-2 rounded-xl border text-sm outline-none focus:border-[var(--accent)]"
                  style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-color)' }}
                />
              </div>
            </div>
          </div>

          {/* Folder & Tags */}
          <div
            className="p-5 rounded-xl border space-y-3.5"
            style={{ backgroundColor: 'var(--bg-panel)', borderColor: 'var(--border-color)' }}
          >
            <h2
              className="text-xs font-semibold uppercase tracking-wider flex items-center gap-1.5"
              style={{ color: 'var(--text-muted)' }}
            >
              <TagIcon className="w-4 h-4" />
              {t('contact.sections.organization')}
            </h2>

            <div className="max-w-xs">
              <label className="block text-xs font-semibold mb-1.5">{t('contact.folder')}</label>
              <select
                value={form.folder_uuid ?? ''}
                onChange={(e) => setForm({ ...form, folder_uuid: e.target.value || null })}
                className="w-full px-3 py-2 rounded-xl border text-sm outline-none cursor-pointer"
                style={{
                  backgroundColor: 'var(--bg-subtle)',
                  borderColor: 'var(--border-color)',
                  color: 'var(--text-primary)',
                }}
              >
                <option value="">{t('contact.noFolder')}</option>
                {folderOptions.map((opt) => (
                  <option key={opt.uuid} value={opt.uuid}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-wrap gap-2">
              {tags.map((tag) => {
                const selected = (form.tag_uuids ?? []).includes(tag.uuid);
                return (
                  <button
                    key={tag.uuid}
                    type="button"
                    onClick={() => toggleFormTag(tag.uuid)}
                    className="px-3 py-1.5 rounded-xl border text-xs font-semibold flex items-center gap-2 cursor-pointer transition-colors"
                    style={{
                      backgroundColor: selected ? 'var(--accent-soft)' : 'var(--bg-subtle)',
                      borderColor: selected ? 'var(--accent)' : 'var(--border-color)',
                    }}
                  >
                    <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: tag.color }} />
                    <span>{formatTagName(tag)}</span>
                    {selected && <Check className="w-3.5 h-3.5" style={{ color: 'var(--accent)' }} />}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Notes */}
          <div
            className="p-5 rounded-xl border space-y-2.5"
            style={{ backgroundColor: 'var(--bg-panel)', borderColor: 'var(--border-color)' }}
          >
            <h2
              className="text-xs font-semibold uppercase tracking-wider flex items-center gap-1.5"
              style={{ color: 'var(--text-muted)' }}
            >
              <StickyNote className="w-4 h-4" />
              {t('contact.sections.notes')}
            </h2>
            <textarea
              rows={4}
              value={form.notes ?? ''}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
              placeholder={t('contact.placeholders.notes')}
              className="w-full px-3 py-2.5 rounded-xl border text-sm outline-none focus:border-[var(--accent)] resize-y"
              style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-color)' }}
            />
          </div>
        </form>
      </main>
    );
  }

  const c = contact!;
  const fullName = [c.first_name, c.middle_name, c.last_name].filter(Boolean).join(' ') || t('list.unnamed');
  const age = c.birthday ? calculateAge(c.birthday) : null;
  const fullStreet = [c.street, c.house_number].filter(Boolean).join(' ');
  const fullCity = [c.postal_code, c.city].filter(Boolean).join(' ');

  // Build full folder path (e.g. "Family / Cousins")
  const assignedFolderPath = (() => {
    if (!c.folder_uuid) return null;
    const segments: string[] = [];
    let current = folderByUuid.get(c.folder_uuid);
    const guard = new Set<string>();
    while (current && !guard.has(current.uuid)) {
      guard.add(current.uuid);
      segments.unshift(current.name);
      current = current.parent_uuid ? folderByUuid.get(current.parent_uuid) : undefined;
    }
    return segments.length > 0 ? segments.join(' / ') : null;
  })();

  const viewInitials =
    ((c.first_name.trim()[0] ?? '') + (c.last_name.trim()[0] ?? '')).toUpperCase() || '?';

  return (
    <main
      className={`${hiddenOnMobile ? 'hidden md:block' : 'block'} flex-1 overflow-y-auto`}
      style={{ backgroundColor: 'var(--bg-app)' }}
    >
      {onMobileBack && (
        <div
          className="md:hidden h-14 px-4 flex items-center border-b shrink-0 sticky top-0 z-10"
          style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-color)' }}
        >
          <button
            type="button"
            onClick={onMobileBack}
            className="flex items-center gap-1.5 text-sm font-semibold cursor-pointer"
            style={{ color: 'var(--accent)' }}
          >
            <ArrowLeft className="w-4 h-4" />
            <span>{t('mobile.backToList')}</span>
          </button>
        </div>
      )}

      <div className="max-w-3xl mx-auto p-4 sm:p-6 space-y-5">
        <div
          className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b"
          style={{ borderColor: 'var(--border-color)' }}
        >
          <div className="flex items-start gap-4 min-w-0">
            {c.photo ? (
              <img
                src={c.photo}
                alt=""
                className="w-16 h-16 rounded-full object-cover border shrink-0"
                style={{ borderColor: 'var(--border-color)' }}
              />
            ) : (
              <div
                className="w-16 h-16 rounded-full flex items-center justify-center text-lg font-semibold shrink-0"
                style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
              >
                {viewInitials}
              </div>
            )}
            <div className="space-y-2 min-w-0">
              <h1 className="text-2xl font-bold leading-snug tracking-tight break-words">{fullName}</h1>
            <div className="flex flex-wrap items-center gap-2">
              {assignedFolderPath && (
                <span
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs font-medium"
                  style={{
                    backgroundColor: 'var(--bg-subtle)',
                    borderColor: 'var(--border-color)',
                    color: 'var(--text-secondary)',
                  }}
                >
                  <FolderIcon className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--accent)' }} />
                  <span>{assignedFolderPath}</span>
                </span>
              )}
              {c.tags.length === 0 ? (
                !assignedFolderPath && (
                  <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
                    {t('contact.noTags')}
                  </span>
                )
              ) : (
                c.tags.map((tag) => (
                  <span
                    key={tag.uuid}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs font-medium"
                    style={{
                      backgroundColor: 'var(--bg-panel)',
                      borderColor: 'var(--border-color)',
                    }}
                  >
                    <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: tag.color }} />
                    {formatTagName(tag)}
                  </span>
                ))
              )}
            </div>
          </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <a
              href={api.getSingleContactVcardUrl(c.uuid, '3.0')}
              download
              className="px-3 py-2 rounded-xl border text-xs font-semibold flex items-center gap-1.5 no-underline transition-colors hover:bg-[var(--bg-hover)]"
              style={{
                backgroundColor: 'var(--bg-panel)',
                borderColor: 'var(--border-color)',
                color: 'var(--text-secondary)',
              }}
            >
              <Download className="w-3.5 h-3.5" />
              {t('contact.exportVcf')}
            </a>

            <button
              type="button"
              onClick={onStartEdit}
              className="px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
              style={{
                backgroundColor: 'var(--accent)',
                color: 'var(--accent-contrast)',
              }}
            >
              <Edit3 className="w-3.5 h-3.5" />
              {t('contact.edit')}
            </button>

            <button
              type="button"
              onClick={() => setShowDeleteConfirm(true)}
              className="px-3 py-2 rounded-xl border text-xs font-semibold flex items-center gap-1.5 cursor-pointer hover:bg-[var(--danger-soft)]"
              style={{
                backgroundColor: 'var(--bg-panel)',
                borderColor: 'var(--border-color)',
                color: 'var(--danger)',
              }}
            >
              <Trash2 className="w-3.5 h-3.5" />
              {t('contact.delete')}
            </button>
          </div>
        </div>

        {/* Emails Card */}
        {(c.email_private || c.email_work) && (
          <div
            className="p-4 rounded-xl border space-y-3"
            style={{ backgroundColor: 'var(--bg-panel)', borderColor: 'var(--border-color)' }}
          >
            <h2
              className="text-xs font-semibold uppercase tracking-wider flex items-center gap-1.5"
              style={{ color: 'var(--text-muted)' }}
            >
              <Mail className="w-3.5 h-3.5" />
              {t('contact.sections.emails')}
            </h2>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-sm">
              {[
                { key: 'email_private', val: c.email_private, Icon: Home },
                { key: 'email_work', val: c.email_work, Icon: Building2 },
              ].map(({ key, val, Icon }) => (
                <div key={key} className="flex items-center justify-between gap-2 min-w-0">
                  <span className="flex items-center gap-1.5 text-xs shrink-0" style={{ color: 'var(--text-muted)' }}>
                    <Icon className="w-3.5 h-3.5" />
                    {t(`contact.fields.${key}`)}:
                  </span>
                  {val ? (
                    <span className="flex items-center gap-1.5 font-medium min-w-0">
                      <a
                        href={`mailto:${val}`}
                        className="hover:underline truncate"
                        style={{ color: 'var(--accent)' }}
                      >
                        {val}
                      </a>
                      <button
                        type="button"
                        onClick={() => void copyToClipboard(key, val)}
                        title={t('contact.copy')}
                        className="p-1 rounded cursor-pointer hover:opacity-75 shrink-0"
                        style={{ color: 'var(--text-muted)' }}
                      >
                        {copiedKey === key ? (
                          <Check className="w-3.5 h-3.5" style={{ color: 'var(--success)' }} />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </span>
                  ) : (
                    <span style={{ color: 'var(--text-muted)' }}>{t('contact.emptyValue')}</span>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div
            className="p-4 rounded-xl border space-y-3"
            style={{ backgroundColor: 'var(--bg-panel)', borderColor: 'var(--border-color)' }}
          >
            <h2
              className="text-xs font-semibold uppercase tracking-wider flex items-center gap-1.5"
              style={{ color: 'var(--text-muted)' }}
            >
              <Phone className="w-3.5 h-3.5" />
              {t('contact.sections.phones')}
            </h2>

            <div className="space-y-2.5 text-sm">
              {[
                { key: 'phone_mobile', val: c.phone_mobile, Icon: Smartphone },
                { key: 'phone_home', val: c.phone_home, Icon: Home },
                { key: 'phone_work', val: c.phone_work, Icon: Building2 },
              ].map(({ key, val, Icon }) => (
                <div key={key} className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 text-xs" style={{ color: 'var(--text-muted)' }}>
                    <Icon className="w-3.5 h-3.5" />
                    {t(`contact.fields.${key}`)}:
                  </span>
                  {val ? (
                    <span className="flex items-center gap-1.5 font-medium">
                      <a
                        href={toTelHref(val)}
                        className="hover:underline"
                        style={{ color: 'var(--accent)' }}
                      >
                        {val}
                      </a>
                      <button
                        type="button"
                        onClick={() => void copyToClipboard(key, val)}
                        title={t('contact.copy')}
                        className="p-1 rounded cursor-pointer hover:opacity-75"
                        style={{ color: 'var(--text-muted)' }}
                      >
                        {copiedKey === key ? (
                          <Check className="w-3.5 h-3.5" style={{ color: 'var(--success)' }} />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </span>
                  ) : (
                    <span style={{ color: 'var(--text-muted)' }}>{t('contact.emptyValue')}</span>
                  )}
                </div>
              ))}
            </div>
          </div>

          <div
            className="p-4 rounded-xl border space-y-3"
            style={{ backgroundColor: 'var(--bg-panel)', borderColor: 'var(--border-color)' }}
          >
            <h2
              className="text-xs font-semibold uppercase tracking-wider flex items-center gap-1.5"
              style={{ color: 'var(--text-muted)' }}
            >
              <MapPin className="w-3.5 h-3.5" />
              {t('contact.sections.address')} & {t('contact.fields.birthday')}
            </h2>

            <div className="space-y-2.5 text-sm">
              <div className="flex items-start justify-between gap-2">
                <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
                  {t('contact.sections.address')}:
                </span>
                {fullStreet || fullCity ? (
                  <div className="text-right font-medium">
                    {fullStreet && <div>{fullStreet}</div>}
                    {fullCity && <div>{fullCity}</div>}
                  </div>
                ) : (
                  <span style={{ color: 'var(--text-muted)' }}>{t('contact.emptyValue')}</span>
                )}
              </div>

              <div className="flex items-center justify-between gap-2 pt-1">
                <span className="flex items-center gap-1.5 text-xs" style={{ color: 'var(--text-muted)' }}>
                  <Cake className="w-3.5 h-3.5" />
                  {t('contact.fields.birthday')}:
                </span>
                {c.birthday ? (
                  <span className="font-medium tabular-nums">
                    {c.birthday}
                    {age !== null ? ` (${t('contact.ageYears', { age })})` : ''}
                  </span>
                ) : (
                  <span style={{ color: 'var(--text-muted)' }}>{t('contact.emptyValue')}</span>
                )}
              </div>
            </div>
          </div>
        </div>

        <div
          className="p-4 rounded-xl border space-y-2"
          style={{ backgroundColor: 'var(--bg-panel)', borderColor: 'var(--border-color)' }}
        >
          <h2
            className="text-xs font-semibold uppercase tracking-wider flex items-center gap-1.5"
            style={{ color: 'var(--text-muted)' }}
          >
            <StickyNote className="w-3.5 h-3.5" />
            {t('contact.sections.notes')}
          </h2>
          {c.notes ? (
            <p className="text-sm whitespace-pre-wrap leading-relaxed">{c.notes}</p>
          ) : (
            <p className="text-sm italic" style={{ color: 'var(--text-muted)' }}>
              {t('contact.emptyValue')}
            </p>
          )}
        </div>

        <div
          className="p-4 rounded-xl border space-y-3"
          style={{ backgroundColor: 'var(--bg-panel)', borderColor: 'var(--border-color)' }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2
              className="text-xs font-semibold uppercase tracking-wider flex items-center gap-1.5"
              style={{ color: 'var(--text-muted)' }}
            >
              <History className="w-3.5 h-3.5" />
              {t('contact.sections.history')}
            </h2>
            {history.length > 0 && (
              <div className="flex items-center gap-2">
                <span
                  className="text-xs px-2 py-0.5 rounded-md tabular-nums"
                  style={{ backgroundColor: 'var(--bg-subtle)', color: 'var(--text-secondary)' }}
                >
                  {t('history.entriesCount', { count: history.length })}
                </span>
                {onClearContactHistory && (
                  <button
                    type="button"
                    onClick={() => setShowClearHistoryConfirm(true)}
                    className="px-2 py-1 rounded-lg border text-[11px] font-semibold flex items-center gap-1 cursor-pointer transition-colors hover:bg-[var(--danger-soft)]"
                    style={{
                      backgroundColor: 'var(--bg-subtle)',
                      borderColor: 'var(--border-color)',
                      color: 'var(--danger)',
                    }}
                  >
                    <Trash2 className="w-3 h-3" />
                    <span>{t('history.clearContact')}</span>
                  </button>
                )}
              </div>
            )}
          </div>

          {history.length === 0 ? (
            <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
              {t('history.empty')}
            </p>
          ) : (
            <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
              {history.map((entry) => (
                <div
                  key={entry.uuid}
                  className="p-3 rounded-xl border text-xs space-y-1.5"
                  style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-color)' }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold">{t(`contact.fields.${entry.field_name}`)}</span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                        {formatTimestamp(entry.changed_at)}
                      </span>
                      {onDeleteHistoryEntry && (
                        <button
                          type="button"
                          onClick={() => void onDeleteHistoryEntry(c.uuid, entry.uuid)}
                          title={t('history.deleteEntry')}
                          aria-label={t('history.deleteEntry')}
                          className="p-1 rounded-md cursor-pointer transition-colors hover:bg-[var(--danger-soft)] hover:text-[var(--danger)]"
                          style={{ color: 'var(--text-muted)' }}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 break-all">
                    <span
                      className="line-through px-2 py-0.5 rounded-md"
                      style={{ backgroundColor: 'var(--danger-soft)', color: 'var(--danger)' }}
                    >
                      {entry.old_value ? entry.old_value : t('history.emptyVal')}
                    </span>
                    <span style={{ color: 'var(--text-muted)' }}>→</span>
                    <span
                      className="font-medium px-2 py-0.5 rounded-md"
                      style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--text-primary)' }}
                    >
                      {entry.new_value ? entry.new_value : t('history.emptyVal')}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div
          className="flex flex-wrap items-center justify-between gap-2 text-xs px-1"
          style={{ color: 'var(--text-muted)' }}
        >
          <span>
            {t('contact.createdAt')}: {formatTimestamp(c.created_at)} · {t('contact.updatedAt')}:{' '}
            {formatTimestamp(c.updated_at)}
          </span>
          <span className="font-mono text-[11px]">
            {t('contact.uuid')}: {c.uuid}
          </span>
        </div>
      </div>

      <ConfirmDialog
        open={showDeleteConfirm}
        title={t('confirm.deleteContactTitle')}
        message={t('contact.confirmDelete', { name: fullName })}
        confirmLabel={t('confirm.delete')}
        cancelLabel={t('confirm.cancel')}
        onCancel={() => setShowDeleteConfirm(false)}
        onConfirm={() => {
          setShowDeleteConfirm(false);
          void onDelete(c);
        }}
      />

      <ConfirmDialog
        open={showClearHistoryConfirm}
        title={t('history.confirmClearContactTitle')}
        message={t('history.confirmClearContactMsg', { name: fullName })}
        confirmLabel={t('confirm.delete')}
        cancelLabel={t('confirm.cancel')}
        onCancel={() => setShowClearHistoryConfirm(false)}
        onConfirm={() => {
          setShowClearHistoryConfirm(false);
          void onClearContactHistory?.(c.uuid);
        }}
      />
    </main>
  );
}
