import {
  normalizeServerUrl,
  type SyncCounts,
  type SyncPullResponse,
  type SyncPushRequest,
  type SyncPushResponse,
  type SyncRunResult,
  type SyncTestResult,
} from '@cardium/shared';
import { remoteFetch } from './http.js';
import type { CardiumRepository } from './repository.js';

export interface SyncConnectionParams {
  serverUrl: string;
  token?: string;
  proxyUrl?: string;
  timeoutMinutes: number;
}

const EMPTY_COUNTS: SyncCounts = { folders: 0, tags: 0, contacts: 0, history: 0 };

function buildAuthHeaders(token?: string): Record<string, string> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  const cleaned = token?.trim();
  if (cleaned) {
    headers.Authorization = `Bearer ${cleaned}`;
  }
  return headers;
}

export class SyncService {
  private readonly repo: CardiumRepository;
  private timer: ReturnType<typeof setInterval> | null = null;
  private isRunning = false;

  constructor(repo: CardiumRepository) {
    this.repo = repo;
  }

  startBackgroundLoop(intervalMs = 60_000): void {
    this.stopBackgroundLoop();
    setTimeout(() => {
      void this.syncIfConfigured();
    }, 2_500).unref?.();

    this.timer = setInterval(() => {
      void this.syncIfConfigured();
    }, intervalMs);
    this.timer.unref?.();
  }

  stopBackgroundLoop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async syncIfConfigured(): Promise<SyncRunResult | null> {
    const settings = this.repo.getSettings();
    if (!settings.sync_server_url.trim()) {
      return null;
    }
    try {
      return await this.runSync();
    } catch {
      return null;
    }
  }

  /** Checks whether a remote Cardium instance is reachable and accepts the request. */
  async testConnection(params: SyncConnectionParams): Promise<SyncTestResult> {
    const base = normalizeServerUrl(params.serverUrl);
    if (!base) {
      return { ok: false, message: 'Server address is empty.', remote_version: null, latency_ms: null };
    }

    const started = Date.now();
    try {
      const res = await remoteFetch(`${base}/api/sync/ping`, {
        headers: buildAuthHeaders(params.token),
        proxyUrl: params.proxyUrl,
        timeoutMs: params.timeoutMinutes * 60_000,
      });
      const latency = Date.now() - started;

      if (res.status === 401) {
        return {
          ok: false,
          message: 'Server reachable, but authentication was rejected.',
          remote_version: null,
          latency_ms: latency,
        };
      }
      if (!res.ok) {
        return {
          ok: false,
          message: `Server responded with HTTP ${res.status}.`,
          remote_version: null,
          latency_ms: latency,
        };
      }

      const data = (await res.json().catch(() => ({}))) as { app?: string; version?: string };
      if (data.app !== 'cardium-address-book') {
        return {
          ok: false,
          message: 'The server responded, but it does not appear to be a Cardium instance.',
          remote_version: null,
          latency_ms: latency,
        };
      }
      return { ok: true, message: 'ok', remote_version: data.version ?? null, latency_ms: latency };
    } catch (err) {
      return {
        ok: false,
        message: err instanceof Error ? err.message : String(err),
        remote_version: null,
        latency_ms: null,
      };
    }
  }

  async runSync(): Promise<SyncRunResult> {
    if (this.isRunning) {
      throw new Error('Synchronization is already in progress.');
    }

    const settings = this.repo.getSettings();
    const baseUrl = normalizeServerUrl(settings.sync_server_url);
    const token = settings.sync_token.trim();

    if (!baseUrl) throw new Error('Sync server address is not configured.');

    this.isRunning = true;
    const since = settings.last_sync_at ?? undefined;
    const requestOptions = {
      proxyUrl: settings.sync_proxy_url || undefined,
      timeoutMs: settings.sync_timeout_minutes * 60_000,
    };

    try {
      const headers = buildAuthHeaders(token);

      // Gather local changes before pulling so freshly pulled data is not pushed back
      const localOutgoing = this.repo.getSyncPullPayload(since);

      // 1. Pull remote changes
      const pullUrl = new URL(`${baseUrl}/api/sync/pull`);
      if (since) pullUrl.searchParams.set('since', since);

      const pullRes = await remoteFetch(pullUrl.toString(), { ...requestOptions, headers });
      if (!pullRes.ok) {
        const errBody = await pullRes.text().catch(() => '');
        throw new Error(`Sync pull failed (${pullRes.status}): ${errBody || pullRes.statusText}`);
      }

      const remotePayload = (await pullRes.json()) as SyncPullResponse;
      const pullApplied = this.repo.applySyncBatch({
        folders: remotePayload.folders ?? [],
        tags: remotePayload.tags ?? [],
        contacts: remotePayload.contacts ?? [],
        history: remotePayload.history ?? [],
      });

      // 2. Push local changes
      const pushBody: SyncPushRequest = {
        folders: localOutgoing.folders,
        tags: localOutgoing.tags,
        contacts: localOutgoing.contacts,
        history: localOutgoing.history,
      };

      let pushedCounts: SyncCounts = { ...EMPTY_COUNTS };
      const hasOutgoing =
        localOutgoing.folders.length > 0 ||
        pushBody.tags.length > 0 ||
        pushBody.contacts.length > 0 ||
        pushBody.history.length > 0;

      if (hasOutgoing) {
        const pushRes = await remoteFetch(`${baseUrl}/api/sync/push`, {
          ...requestOptions,
          method: 'POST',
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify(pushBody),
        });

        if (!pushRes.ok) {
          const errBody = await pushRes.text().catch(() => '');
          throw new Error(`Sync push failed (${pushRes.status}): ${errBody || pushRes.statusText}`);
        }

        const pushJson = (await pushRes.json()) as SyncPushResponse;
        pushedCounts = { ...EMPTY_COUNTS, ...pushJson.applied };
      }

      const syncedAt = remotePayload.server_time || new Date().toISOString();
      this.repo.updateSettings({
        last_sync_at: syncedAt,
        last_sync_status: 'success',
        last_sync_error: null,
      });

      return { synced_at: syncedAt, pulled: pullApplied.applied, pushed: pushedCounts };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.repo.updateSettings({ last_sync_status: 'error', last_sync_error: message });
      throw err;
    } finally {
      this.isRunning = false;
    }
  }
}
