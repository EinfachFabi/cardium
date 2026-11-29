import type {
  AppSettings,
  ChangeWaitResponse,
  Contact,
  ContactAuditEntry,
  ContactInput,
  ContactListQuery,
  Folder,
  FolderInput,
  ImportSummary,
  SyncRunResult,
  SyncTestResult,
  SystemInfo,
  Tag,
  TagInput,
  UpdateCheckResult,
} from '@cardium/shared';

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    ...(init?.headers as Record<string, string> | undefined),
  };
  if (init?.body !== undefined && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }

  const res = await fetch(url, { ...init, headers });
  if (res.status === 204) {
    return undefined as T;
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const message =
      (data && typeof data === 'object' && 'error' in data && typeof data.error === 'string'
        ? data.error
        : null) ?? `Request failed (${res.status})`;
    throw new Error(message);
  }
  return data as T;
}

export const api = {
  // Contacts
  async listContacts(query: ContactListQuery = {}): Promise<Contact[]> {
    const params = new URLSearchParams();
    if (query.search) params.set('search', query.search);
    if (query.tagUuid) params.set('tagUuid', query.tagUuid);
    if (query.folderUuid) params.set('folderUuid', query.folderUuid);
    if (query.sortBy) params.set('sortBy', query.sortBy);
    if (query.sortDir) params.set('sortDir', query.sortDir);
    const qs = params.toString();
    const res = await requestJson<{ contacts: Contact[] }>(`/api/contacts${qs ? `?${qs}` : ''}`);
    return res.contacts;
  },

  async getContact(uuid: string): Promise<{ contact: Contact; history: ContactAuditEntry[] }> {
    return requestJson<{ contact: Contact; history: ContactAuditEntry[] }>(
      `/api/contacts/${encodeURIComponent(uuid)}`,
    );
  },

  async createContact(input: ContactInput): Promise<{ contact: Contact; history: ContactAuditEntry[] }> {
    return requestJson<{ contact: Contact; history: ContactAuditEntry[] }>('/api/contacts', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  async updateContact(
    uuid: string,
    input: ContactInput,
  ): Promise<{ contact: Contact; history: ContactAuditEntry[] }> {
    return requestJson<{ contact: Contact; history: ContactAuditEntry[] }>(
      `/api/contacts/${encodeURIComponent(uuid)}`,
      {
        method: 'PUT',
        body: JSON.stringify(input),
      },
    );
  },

  async moveContactToFolder(uuid: string, folderUuid: string | null): Promise<Contact> {
    const res = await requestJson<{ contact: Contact }>(
      `/api/contacts/${encodeURIComponent(uuid)}/folder`,
      {
        method: 'PUT',
        body: JSON.stringify({ folder_uuid: folderUuid }),
      },
    );
    return res.contact;
  },

  async deleteContact(uuid: string): Promise<void> {
    await requestJson<void>(`/api/contacts/${encodeURIComponent(uuid)}`, {
      method: 'DELETE',
    });
  },

  getSingleContactVcardUrl(uuid: string, version: '3.0' | '4.0' = '3.0'): string {
    return `/api/contacts/${encodeURIComponent(uuid)}/export/vcard?version=${version}`;
  },

  // Folders
  async listFolders(): Promise<Folder[]> {
    const res = await requestJson<{ folders: Folder[] }>('/api/folders');
    return res.folders;
  },

  async createFolder(name: string, parentUuid: string | null = null): Promise<Folder> {
    const res = await requestJson<{ folder: Folder }>('/api/folders', {
      method: 'POST',
      body: JSON.stringify({ name, parent_uuid: parentUuid }),
    });
    return res.folder;
  },

  async updateFolder(uuid: string, patch: FolderInput): Promise<Folder> {
    const res = await requestJson<{ folder: Folder }>(`/api/folders/${encodeURIComponent(uuid)}`, {
      method: 'PUT',
      body: JSON.stringify(patch),
    });
    return res.folder;
  },

  async deleteFolder(uuid: string): Promise<void> {
    await requestJson<void>(`/api/folders/${encodeURIComponent(uuid)}`, {
      method: 'DELETE',
    });
  },

  // Tags
  async listTags(): Promise<Tag[]> {
    const res = await requestJson<{ tags: Tag[] }>('/api/tags');
    return res.tags;
  },

  async createTag(input: TagInput): Promise<Tag> {
    const res = await requestJson<{ tag: Tag }>('/api/tags', {
      method: 'POST',
      body: JSON.stringify(input),
    });
    return res.tag;
  },

  async updateTag(uuid: string, input: TagInput): Promise<Tag> {
    const res = await requestJson<{ tag: Tag }>(`/api/tags/${encodeURIComponent(uuid)}`, {
      method: 'PUT',
      body: JSON.stringify(input),
    });
    return res.tag;
  },

  async deleteTag(uuid: string): Promise<void> {
    await requestJson<void>(`/api/tags/${encodeURIComponent(uuid)}`, {
      method: 'DELETE',
    });
  },

  // Settings
  async getSettings(): Promise<AppSettings> {
    const res = await requestJson<{ settings: AppSettings }>('/api/settings');
    return res.settings;
  },

  async updateSettings(patch: Partial<AppSettings>): Promise<AppSettings> {
    const res = await requestJson<{ settings: AppSettings }>('/api/settings', {
      method: 'PUT',
      body: JSON.stringify(patch),
    });
    return res.settings;
  },

  async regenerateServerToken(): Promise<AppSettings> {
    const res = await requestJson<{ settings: AppSettings }>(
      '/api/settings/regenerate-server-token',
      { method: 'POST' },
    );
    return res.settings;
  },

  // Sync
  async testSyncConnection(params: {
    server_url: string;
    token: string;
    proxy_url: string;
    timeout_minutes: number;
  }): Promise<SyncTestResult> {
    return requestJson<SyncTestResult>('/api/sync/test', {
      method: 'POST',
      body: JSON.stringify(params),
    });
  },

  async triggerSync(): Promise<{ result: SyncRunResult; settings: AppSettings }> {
    return requestJson<{ result: SyncRunResult; settings: AppSettings }>('/api/sync/trigger', {
      method: 'POST',
    });
  },

  /** Long-polls the local backend until data or the sync status changes (live UI updates). */
  async waitForChanges(
    since: { rev: number; version: number } | null,
    signal?: AbortSignal,
  ): Promise<ChangeWaitResponse> {
    const params = new URLSearchParams({ timeout_ms: '25000' });
    if (since) {
      params.set('since_rev', String(since.rev));
      params.set('since_version', String(since.version));
    }
    return requestJson<ChangeWaitResponse>(`/api/events/wait?${params.toString()}`, { signal });
  },

  // System & Updates
  async getSystemInfo(): Promise<SystemInfo> {
    return requestJson<SystemInfo>('/api/system/info');
  },

  async checkForUpdates(): Promise<UpdateCheckResult> {
    return requestJson<UpdateCheckResult>('/api/system/update-check');
  },

  // Import / Export
  async importVcard(content: string): Promise<ImportSummary> {
    const res = await requestJson<{ summary: ImportSummary }>('/api/import/vcard', {
      method: 'POST',
      body: JSON.stringify({ content }),
    });
    return res.summary;
  },

  async importCsv(content: string): Promise<ImportSummary> {
    const res = await requestJson<{ summary: ImportSummary }>('/api/import/csv', {
      method: 'POST',
      body: JSON.stringify({ content }),
    });
    return res.summary;
  },

  async importJson(content: string): Promise<ImportSummary> {
    const res = await requestJson<{ summary: ImportSummary }>('/api/import/json', {
      method: 'POST',
      body: JSON.stringify({ content }),
    });
    return res.summary;
  },
};
