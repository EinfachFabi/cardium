export type LanguageCode = 'en' | 'de';

export interface LanguageOption {
  code: LanguageCode;
  label: string;
  nativeLabel: string;
}

export const SUPPORTED_LANGUAGES: readonly LanguageOption[] = [
  { code: 'en', label: 'English', nativeLabel: 'English' },
  { code: 'de', label: 'German', nativeLabel: 'Deutsch' },
] as const;

export type ThemeMode = 'light' | 'dark' | 'system';

export const DEFAULT_TAG_UUIDS = {
  PRIVATE: '00000000-0000-4000-8000-000000000001',
  WORK: '00000000-0000-4000-8000-000000000002',
} as const;

export interface Tag {
  uuid: string;
  name: string;
  color: string;
  is_default: boolean;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

export interface TagInput {
  name: string;
  color?: string;
}

export interface Contact {
  uuid: string;
  first_name: string;
  last_name: string;
  middle_name: string;
  birthday: string;
  phone_home: string;
  phone_work: string;
  phone_mobile: string;
  street: string;
  house_number: string;
  postal_code: string;
  city: string;
  notes: string;
  tags: Tag[];
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

export interface ContactInput {
  first_name: string;
  last_name: string;
  middle_name?: string;
  birthday?: string;
  phone_home?: string;
  phone_work?: string;
  phone_mobile?: string;
  street?: string;
  house_number?: string;
  postal_code?: string;
  city?: string;
  notes?: string;
  tag_uuids?: string[];
}

export const AUDITED_CONTACT_FIELDS = [
  'first_name',
  'last_name',
  'middle_name',
  'birthday',
  'phone_home',
  'phone_work',
  'phone_mobile',
  'street',
  'house_number',
  'postal_code',
  'city',
  'notes',
  'tags',
] as const;

export type AuditedContactField = (typeof AUDITED_CONTACT_FIELDS)[number];

export interface ContactAuditEntry {
  uuid: string;
  contact_uuid: string;
  field_name: string;
  old_value: string | null;
  new_value: string | null;
  changed_at: string;
}

export type ContactSortField =
  | 'last_name'
  | 'first_name'
  | 'city'
  | 'birthday'
  | 'updated_at';

export type SortDirection = 'asc' | 'desc';

export interface ContactListQuery {
  search?: string;
  tagUuid?: string;
  sortBy?: ContactSortField;
  sortDir?: SortDirection;
}

export interface AppSettings {
  language: LanguageCode;
  theme: ThemeMode;
  sync_enabled: boolean;
  sync_server_url: string;
  sync_token: string;
  server_auth_token: string;
  last_sync_at: string | null;
  last_sync_status: 'idle' | 'success' | 'error';
  last_sync_error: string | null;
}

export interface SyncContactRecord {
  uuid: string;
  first_name: string;
  last_name: string;
  middle_name: string;
  birthday: string;
  phone_home: string;
  phone_work: string;
  phone_mobile: string;
  street: string;
  house_number: string;
  postal_code: string;
  city: string;
  notes: string;
  tag_uuids: string[];
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

export interface SyncPullResponse {
  server_time: string;
  tags: Tag[];
  contacts: SyncContactRecord[];
  history: ContactAuditEntry[];
}

export interface SyncPushRequest {
  tags: Tag[];
  contacts: SyncContactRecord[];
  history: ContactAuditEntry[];
}

export interface SyncPushResponse {
  server_time: string;
  applied: {
    tags: number;
    contacts: number;
    history: number;
  };
}

export interface SyncRunResult {
  synced_at: string;
  pulled: {
    tags: number;
    contacts: number;
    history: number;
  };
  pushed: {
    tags: number;
    contacts: number;
    history: number;
  };
}

export interface JsonBackupPayload {
  format: 'cardium-backup';
  version: 1;
  exported_at: string;
  tags: Tag[];
  contacts: SyncContactRecord[];
  history: ContactAuditEntry[];
}

export interface ImportSummary {
  imported: number;
  updated: number;
  skipped: number;
  tagsCreated: number;
}
