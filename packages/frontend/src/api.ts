import type {
  AppSettings,
  Contact,
  ContactAuditEntry,
  ContactInput,
  ContactListQuery,
  ImportSummary,
  SyncRunResult,
  Tag,
  TagInput,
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
    if (query.sortBy) params.set('sortBy', query.sortBy);
    if (query.sortDir) params.set('sortDir', query.sortDir);
    const qs = params.toString();
    const res = await requestJson<{ contacts: Contact[] }>(
      `/api/contacts${qs ? `?${qs}` : ''}`,
    );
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

  async deleteContact(uuid: string): Promise<void> {
    await requestJson<void>(`/api/contacts/${encodeURIComponent(uuid)}`, {
      method: 'DELETE',
    });
  },

  getSingleContactVcardUrl(uuid: string, version: '3.0' | '4.0' = '3.0'): string {
    return `/api/contacts/${encodeURIComponent(uuid)}/export/vcard?version=${version}`;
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
  async triggerSync(): Promise<{ result: SyncRunResult; settings: AppSettings }> {
    return requestJson<{ result: SyncRunResult; settings: AppSettings }>('/api/sync/trigger', {
      method: 'POST',
    });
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
