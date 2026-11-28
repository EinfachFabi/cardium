import type {
  SyncPullResponse,
  SyncPushRequest,
  SyncPushResponse,
  SyncRunResult,
} from '@cardium/shared';
import type { CardiumRepository } from './repository.js';

export class SyncService {
  private readonly repo: CardiumRepository;
  private timer: ReturnType<typeof setInterval> | null = null;
  private isRunning = false;

  constructor(repo: CardiumRepository) {
    this.repo = repo;
  }

  startBackgroundLoop(intervalMs = 60_000): void {
    this.stopBackgroundLoop();
    // Run an initial sync shortly after startup if configured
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
    if (!settings.sync_enabled || !settings.sync_server_url || !settings.sync_token) {
      return null;
    }
    try {
      return await this.runSync();
    } catch {
      // Error already recorded in settings
      return null;
    }
  }

  async runSync(): Promise<SyncRunResult> {
    if (this.isRunning) {
      throw new Error('Synchronization is already in progress.');
    }

    const settings = this.repo.getSettings();
    const baseUrl = settings.sync_server_url.trim().replace(/\/+$/, '');
    const token = settings.sync_token.trim();

    if (!baseUrl) {
      throw new Error('Sync server URL is not configured.');
    }
    if (!token) {
      throw new Error('Sync authentication token is not configured.');
    }

    this.isRunning = true;
    const since = settings.last_sync_at ?? undefined;

    try {
      const headers: Record<string, string> = {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
      };

      // Gather local changes before pulling so we don't needlessly re-push what we just pulled
      const localOutgoing = this.repo.getSyncPullPayload(since);

      // 1. Pull remote changes since last sync
      const pullUrl = new URL(`${baseUrl}/api/sync/pull`);
      if (since) {
        pullUrl.searchParams.set('since', since);
      }

      const pullRes = await fetch(pullUrl.toString(), { method: 'GET', headers });
      if (!pullRes.ok) {
        const errBody = await pullRes.text().catch(() => '');
        throw new Error(`Sync pull failed (${pullRes.status}): ${errBody || pullRes.statusText}`);
      }

      const remotePayload = (await pullRes.json()) as SyncPullResponse;
      const pullApplied = this.repo.applySyncBatch({
        tags: remotePayload.tags ?? [],
        contacts: remotePayload.contacts ?? [],
        history: remotePayload.history ?? [],
      });

      // 2. Push local changes since last sync
      const pushBody: SyncPushRequest = {
        tags: localOutgoing.tags,
        contacts: localOutgoing.contacts,
        history: localOutgoing.history,
      };

      let pushedCounts = { tags: 0, contacts: 0, history: 0 };
      if (
        pushBody.tags.length > 0 ||
        pushBody.contacts.length > 0 ||
        pushBody.history.length > 0
      ) {
        const pushRes = await fetch(`${baseUrl}/api/sync/push`, {
          method: 'POST',
          headers: {
            ...headers,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(pushBody),
        });

        if (!pushRes.ok) {
          const errBody = await pushRes.text().catch(() => '');
          throw new Error(`Sync push failed (${pushRes.status}): ${errBody || pushRes.statusText}`);
        }

        const pushJson = (await pushRes.json()) as SyncPushResponse;
        pushedCounts = pushJson.applied;
      }

      const syncedAt = remotePayload.server_time || new Date().toISOString();
      this.repo.updateSettings({
        last_sync_at: syncedAt,
        last_sync_status: 'success',
        last_sync_error: null,
      });

      return {
        synced_at: syncedAt,
        pulled: pullApplied.applied,
        pushed: pushedCounts,
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.repo.updateSettings({
        last_sync_status: 'error',
        last_sync_error: message,
      });
      throw err;
    } finally {
      this.isRunning = false;
    }
  }
}
