import { formatPhoneNumber } from './phone.js';
import {
  type AppSettings,
  type ContactInput,
  type ContactSortField,
  type FolderInput,
  type LanguageCode,
  type SortDirection,
  SUPPORTED_LANGUAGES,
  type TagInput,
  THEME_IDS,
  type ThemeMode,
} from './types.js';

const DATE_REGEX = /^(\d{4}-\d{2}-\d{2}|--\d{2}-\d{2})$/;
const HEX_COLOR_REGEX = /^#[0-9a-fA-F]{6}$/;
const PHOTO_DATA_URL_REGEX = /^data:image\/(webp|jpeg|jpg|png|gif);base64,[A-Za-z0-9+/=]+$/i;
const UNSPACED_PHONE_REGEX = /^(?:\+\d{4,}|0\d{4,}|1[567]\d{5,})$/;
export const MAX_PHOTO_DATA_URL_LENGTH = 350_000;

/**
 * Validates that a non-empty email string contains an `@` symbol with non-empty local
 * and domain parts and no whitespace (rejects plain words and malformed addresses).
 */
export function isValidEmail(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed || /\s/.test(trimmed)) return false;
  const parts = trimmed.split('@');
  if (parts.length !== 2) return false;
  const [local, domain] = parts;
  if (!local || !domain) return false;
  if (local.startsWith('.') || local.endsWith('.')) return false;
  if (domain.startsWith('.') || domain.endsWith('.')) return false;
  return true;
}

function normalizePhoneField(value: unknown): string {
  const cleaned = cleanString(value);
  if (!cleaned) return '';
  if (UNSPACED_PHONE_REGEX.test(cleaned)) {
    return formatPhoneNumber(cleaned);
  }
  return cleaned;
}

export function cleanString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function optionalUuid(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

export function normalizeContactInput(raw: Partial<ContactInput> | Record<string, unknown>): ContactInput {
  const tagUuids = Array.isArray(raw.tag_uuids)
    ? Array.from(
        new Set(
          raw.tag_uuids.filter((item): item is string => typeof item === 'string' && item.trim().length > 0),
        ),
      )
    : [];

  const result: ContactInput = {
    first_name: cleanString(raw.first_name),
    last_name: cleanString(raw.last_name),
    middle_name: cleanString(raw.middle_name),
    birthday: cleanString(raw.birthday),
    email_private: cleanString(raw.email_private),
    email_work: cleanString(raw.email_work),
    phone_home: normalizePhoneField(raw.phone_home),
    phone_work: normalizePhoneField(raw.phone_work),
    phone_mobile: normalizePhoneField(raw.phone_mobile),
    street: cleanString(raw.street),
    house_number: cleanString(raw.house_number),
    postal_code: cleanString(raw.postal_code),
    city: cleanString(raw.city),
    notes: typeof raw.notes === 'string' ? raw.notes.replace(/\r\n/g, '\n').trim() : '',
    tag_uuids: tagUuids,
  };

  if ('folder_uuid' in raw) {
    result.folder_uuid = optionalUuid(raw.folder_uuid);
  }
  if ('photo' in raw && raw.photo !== undefined) {
    result.photo = typeof raw.photo === 'string' ? raw.photo.trim().replace(/\s+/g, '') : '';
  }

  return result;
}

export function validateContactInput(input: ContactInput): { valid: boolean; error?: string } {
  if (!input.first_name && !input.last_name) {
    return { valid: false, error: 'Either first name or last name is required.' };
  }
  if (input.birthday && !DATE_REGEX.test(input.birthday)) {
    return { valid: false, error: 'Birthday must be in YYYY-MM-DD format.' };
  }
  if (input.email_private && !isValidEmail(input.email_private)) {
    return { valid: false, error: 'Private email address is invalid (must contain @).' };
  }
  if (input.email_work && !isValidEmail(input.email_work)) {
    return { valid: false, error: 'Work email address is invalid (must contain @).' };
  }
  if (input.photo) {
    if (input.photo.length > MAX_PHOTO_DATA_URL_LENGTH) {
      return { valid: false, error: 'Contact photo is too large (max 256 KB).' };
    }
    if (!PHOTO_DATA_URL_REGEX.test(input.photo)) {
      return { valid: false, error: 'Contact photo must be a valid base64 WebP, JPEG, PNG, or GIF data URL.' };
    }
  }
  return { valid: true };
}

export function normalizeTagInput(raw: Partial<TagInput> | Record<string, unknown>): TagInput {
  const color = cleanString(raw.color);
  return {
    name: cleanString(raw.name),
    color: HEX_COLOR_REGEX.test(color) ? color.toLowerCase() : '#5b8def',
  };
}

export function validateTagInput(input: TagInput): { valid: boolean; error?: string } {
  if (!input.name) {
    return { valid: false, error: 'Tag name is required.' };
  }
  if (input.name.length > 64) {
    return { valid: false, error: 'Tag name must be 64 characters or fewer.' };
  }
  return { valid: true };
}

export function normalizeFolderInput(raw: Record<string, unknown>): FolderInput {
  const result: FolderInput = {};
  if ('name' in raw) result.name = cleanString(raw.name);
  if ('parent_uuid' in raw) result.parent_uuid = optionalUuid(raw.parent_uuid);
  return result;
}

export function validateFolderName(name: string): { valid: boolean; error?: string } {
  if (!name) return { valid: false, error: 'Folder name is required.' };
  if (name.length > 128) return { valid: false, error: 'Folder name must be 128 characters or fewer.' };
  return { valid: true };
}

export function isLanguageCode(value: unknown): value is LanguageCode {
  return SUPPORTED_LANGUAGES.some((lang) => lang.code === value);
}

export function normalizeServerUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  return /^https?:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
}

export function isThemeMode(value: unknown): value is ThemeMode {
  return (THEME_IDS as readonly unknown[]).includes(value);
}

export function isContactSortField(value: unknown): value is ContactSortField {
  return (
    value === 'last_name' ||
    value === 'first_name' ||
    value === 'city' ||
    value === 'birthday' ||
    value === 'updated_at'
  );
}

export function isSortDirection(value: unknown): value is SortDirection {
  return value === 'asc' || value === 'desc';
}

function toNumber(value: unknown): number | null {
  const num = typeof value === 'string' ? Number.parseFloat(value) : value;
  return typeof num === 'number' && Number.isFinite(num) ? num : null;
}

export function sanitizeSettingsPatch(patch: Record<string, unknown>): Partial<AppSettings> {
  const result: Partial<AppSettings> = {};
  if (typeof patch.setup_completed === 'boolean') result.setup_completed = patch.setup_completed;
  if (isLanguageCode(patch.language)) result.language = patch.language;
  if (isThemeMode(patch.theme)) result.theme = patch.theme;

  const zoom = toNumber(patch.zoom_factor);
  if (zoom !== null && zoom >= 0.5 && zoom <= 3) result.zoom_factor = Math.round(zoom * 100) / 100;

  if (typeof patch.sync_enabled === 'boolean') result.sync_enabled = patch.sync_enabled;
  if (typeof patch.sync_server_url === 'string') {
    result.sync_server_url = normalizeServerUrl(patch.sync_server_url);
  }
  if (typeof patch.sync_token === 'string') result.sync_token = patch.sync_token.trim();
  if (typeof patch.sync_proxy_url === 'string') result.sync_proxy_url = patch.sync_proxy_url.trim();

  const timeout = toNumber(patch.sync_timeout_minutes);
  if (timeout !== null && timeout >= 0.1 && timeout <= 120) result.sync_timeout_minutes = timeout;

  if (typeof patch.server_auth_token === 'string') result.server_auth_token = patch.server_auth_token.trim();
  return result;
}
