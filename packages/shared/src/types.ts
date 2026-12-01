export type LanguageCode = 'en' | 'de';

export interface LanguageOption {
  code: LanguageCode;
  label: string;
  nativeLabel: string;
}

export const SUPPORTED_LANGUAGES: readonly LanguageOption[] = [
  { code: 'en', label: 'English', nativeLabel: 'English' },
  { code: 'de', label: 'German', nativeLabel: 'Deutsch' },
];

// ---------- Themes & Appearance ----------

export const THEME_IDS = [
  'standard-dark',
  'standard-light',
  'monokai',
  'nord',
  'midnight',
  'solarized-light',
] as const;
export type ThemeId = (typeof THEME_IDS)[number];
export type ThemeMode = ThemeId;
export const DEFAULT_THEME: ThemeId = 'standard-dark';
/** User-facing default zoom factor (1.0 = "100%" in Settings). */
export const DEFAULT_ZOOM_FACTOR = 1;
/** Base render scale applied underneath zoom_factor so 100% in Settings renders at 110%. */
export const BASE_RENDER_SCALE = 1.1;

export interface ThemePalette {
  dark: boolean;
  app: string;
  sidebar: string;
  panel: string;
  border: string;
  text: string;
  muted: string;
  accent: string;
  accentContrast: string;
}

/** Base colors per theme (used for previews, splash screens and native window backgrounds). */
export const THEME_PALETTES: Record<ThemeId, ThemePalette> = {
  'standard-dark': {
    dark: true,
    app: '#252525',
    sidebar: '#1c1c1c',
    panel: '#2b2b2b',
    border: '#3a3a3a',
    text: '#dcdcdc',
    muted: '#858585',
    accent: '#5e9ce0',
    accentContrast: '#ffffff',
  },
  'standard-light': {
    dark: false,
    app: '#ffffff',
    sidebar: '#f2f2f2',
    panel: '#ffffff',
    border: '#dcdcdc',
    text: '#222222',
    muted: '#777777',
    accent: '#2f6fb7',
    accentContrast: '#ffffff',
  },
  monokai: {
    dark: true,
    app: '#272822',
    sidebar: '#1e1f1c',
    panel: '#2f3129',
    border: '#49483e',
    text: '#f8f8f2',
    muted: '#a6a28c',
    accent: '#66d9ef',
    accentContrast: '#1e1f1c',
  },
  nord: {
    dark: true,
    app: '#2e3440',
    sidebar: '#272c36',
    panel: '#3b4252',
    border: '#434c5e',
    text: '#eceff4',
    muted: '#9aa3b5',
    accent: '#88c0d0',
    accentContrast: '#2e3440',
  },
  midnight: {
    dark: true,
    app: '#1e1f29',
    sidebar: '#181920',
    panel: '#282a36',
    border: '#3a3c4e',
    text: '#f8f8f2',
    muted: '#8b8fa8',
    accent: '#bd93f9',
    accentContrast: '#1e1f29',
  },
  'solarized-light': {
    dark: false,
    app: '#fdf6e3',
    sidebar: '#eee8d5',
    panel: '#fffbf0',
    border: '#d6cfb8',
    text: '#073642',
    muted: '#839496',
    accent: '#268bd2',
    accentContrast: '#ffffff',
  },
};

export const ZOOM_LEVELS: readonly number[] = [0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75];

export type RuntimeMode = 'desktop' | 'docker' | 'server';

// ---------- Tags & Folders ----------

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

export interface Folder {
  uuid: string;
  name: string;
  parent_uuid: string | null;
  sort_order: number;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

export interface FolderInput {
  name?: string;
  parent_uuid?: string | null;
}

// ---------- Contacts ----------

export interface Contact {
  uuid: string;
  folder_uuid: string | null;
  first_name: string;
  last_name: string;
  middle_name: string;
  birthday: string;
  email_private: string;
  email_work: string;
  phone_home: string;
  phone_work: string;
  phone_mobile: string;
  street: string;
  house_number: string;
  postal_code: string;
  city: string;
  notes: string;
  photo: string;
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
  email_private?: string;
  email_work?: string;
  phone_home?: string;
  phone_work?: string;
  phone_mobile?: string;
  street?: string;
  house_number?: string;
  postal_code?: string;
  city?: string;
  notes?: string;
  photo?: string;
  tag_uuids?: string[];
  /** undefined = keep current folder, null = root (no folder) */
  folder_uuid?: string | null;
}

export const AUDITED_CONTACT_FIELDS = [
  'first_name',
  'last_name',
  'middle_name',
  'birthday',
  'email_private',
  'email_work',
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
  deleted_at?: string | null;
}

export type ContactSortField = 'last_name' | 'first_name' | 'city' | 'birthday' | 'updated_at';

export type SortDirection = 'asc' | 'desc';

export interface ContactListQuery {
  search?: string;
  tagUuid?: string;
  folderUuid?: string;
  sortBy?: ContactSortField;
  sortDir?: SortDirection;
}

// ---------- Settings ----------

export interface AppSettings {
  setup_completed: boolean;
  language: LanguageCode;
  theme: ThemeMode;
  zoom_factor: number;
  sync_enabled: boolean;
  sync_server_url: string;
  sync_token: string;
  sync_proxy_url: string;
  sync_timeout_minutes: number;
  server_auth_token: string;
  last_sync_at: string | null;
  last_sync_status: 'idle' | 'success' | 'error';
  last_sync_error: string | null;
}

// ---------- Bulk Actions & Duplicate Merge ----------

export type BulkContactAction =
  | { action: 'move_folder'; contact_uuids: string[]; folder_uuid: string | null }
  | { action: 'add_tag'; contact_uuids: string[]; tag_uuid: string }
  | { action: 'remove_tag'; contact_uuids: string[]; tag_uuid: string }
  | { action: 'delete'; contact_uuids: string[] };

export type DuplicateMatchReason = 'name' | 'phone' | 'email';

export interface DuplicateGroup {
  id: string;
  reasons: DuplicateMatchReason[];
  contacts: Contact[];
}

export interface MergeContactsRequest {
  primary_uuid: string;
  duplicate_uuids: string[];
  merged_input: ContactInput;
}

// ---------- Sync ----------

export interface SyncContactRecord {
  uuid: string;
  folder_uuid?: string | null;
  first_name: string;
  last_name: string;
  middle_name: string;
  birthday: string;
  email_private?: string;
  email_work?: string;
  phone_home: string;
  phone_work: string;
  phone_mobile: string;
  street: string;
  house_number: string;
  postal_code: string;
  city: string;
  notes: string;
  photo?: string;
  tag_uuids: string[];
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

export interface SyncPullResponse {
  server_time: string;
  /** Change revision of the remote instance at the time of the pull (v0.2.0+). Used as the next pull cursor. */
  server_rev?: number;
  folders: Folder[];
  tags: Tag[];
  contacts: SyncContactRecord[];
  history: ContactAuditEntry[];
}

export interface SyncPushRequest {
  folders?: Folder[];
  tags: Tag[];
  contacts: SyncContactRecord[];
  history: ContactAuditEntry[];
}

export interface SyncCounts {
  folders: number;
  tags: number;
  contacts: number;
  history: number;
}

export interface SyncPushResponse {
  server_time: string;
  applied: SyncCounts;
  /** Change revision of the receiving instance before / after applying the batch (v0.2.0+). */
  server_rev_before?: number;
  server_rev?: number;
}

/** Response of the long-polling change feeds (`/api/sync/wait` and `/api/events/wait`). */
export interface ChangeWaitResponse {
  /** Current data change revision of the instance. */
  rev: number;
  /** In-memory state version (also bumps on sync status changes); only meaningful for `/api/events/wait`. */
  version: number;
  /** Whether the response was triggered by a change (false = long-poll timeout). */
  changed: boolean;
}

export interface SyncRunResult {
  synced_at: string;
  pulled: SyncCounts;
  pushed: SyncCounts;
}

export interface SyncTestResult {
  ok: boolean;
  message: string;
  remote_version: string | null;
  latency_ms: number | null;
}

// ---------- Backup / Import ----------

export interface JsonBackupPayload {
  format: 'cardium-backup';
  version: 1;
  exported_at: string;
  folders?: Folder[];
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

// ---------- System / Updates ----------

export interface SystemInfo {
  app: string;
  version: string;
  runtime: RuntimeMode;
  platform: string;
  arch: string;
  node_version: string;
  contacts_count: number;
  folders_count: number;
  tags_count: number;
  history_count: number;
  update_repo: string;
}

export interface ReleaseAsset {
  name: string;
  download_url: string;
  size: number;
}

export interface UpdateCheckResult {
  repo: string;
  current_version: string;
  latest_version: string | null;
  has_update: boolean;
  release_name: string | null;
  release_notes: string | null;
  release_url: string;
  published_at: string | null;
  assets: ReleaseAsset[];
  /** 'no-releases' when the repository has no published release yet, otherwise an error message */
  error: string | null;
}
