import {
  type ChangeWaitResponse,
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

export interface SyncServiceOptions {
  /** Called after every sync attempt (data may have been pulled and the sync status has changed). */
  onStateChange?: () => void;
}

const EMPTY_COUNTS: SyncCounts = { folders: 0, tags: 0, contacts: 0, history: 0 };

/** How long the remote server keeps a live-sync long-poll open before answering "no change". */
const LIVE_WAIT_MS = 25_000;
/** Debounce for pushing local changes (coalesces bursts like imports or quick successive edits). */
const LOCAL_CHANGE_DEBOUNCE_MS = 250;
/** Maximum backoff between reconnect attempts when the remote server is unreachable. */
const MAX_RECONNECT_DELAY_MS = 30_000;
/** Poll interval used when the remote server does not support live sync (Cardium < 0.2.0). */
const LEGACY_POLL_MS = 30_000;

function buildAuthHeaders(token?: string): Record<string, string> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  const cleaned = token?.trim();
  if (cleaned) {
    headers.Authorization = `Bearer ${cleaned}`;
  }
  return headers;
}

function hasRecords(payload: SyncPushRequest): boolean {
  return (
    (payload.folders?.length ?? 0) > 0 ||
    payload.tags.length > 0 ||
    payload.contacts.length > 0 ||
    payload.history.length > 0
  );
}

/**
 * Bidirectional instance-to-instance synchronization.
 *
 * - Change tracking uses per-instance change revisions (`sync_rev`) instead of wall-clock timestamps,
 *   so clock differences between machines can no longer cause local changes to be skipped.
 * - Live sync: local changes are pushed immediately (debounced) and remote changes are received via a
 *   long-poll on the remote `/api/sync/wait` endpoint. A full sync runs right at startup and whenever the
 *   connection to the remote server is re-established.
 */
export class SyncService {
  private readonly repo: CardiumRepository;
  private readonly onStateChange?: () => void;

  private running: Promise<SyncRunResult> | null = null;
  private queued: Promise<SyncRunResult> | null = null;
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private fallbackTimer: ReturnType<typeof setInterval> | null = null;

  private loopActive = false;
  private stopped = true;
  private watchAbort: AbortController | null = null;
  private runAbort: AbortController | null = null;
  private wakeSleep: (() => void) | null = null;

  constructor(repo: CardiumRepository, options: SyncServiceOptions = {}) {
    this.repo = repo;
    this.onStateChange = options.onStateChange;
  }

  // ---------- Background / Live Sync ----------

  /** Starts live sync: initial sync shortly after startup, live long-poll watcher and a periodic safety net. */
  startBackgroundLoop(fallbackIntervalMs = 60_000, initialDelayMs = 350): void {
    this.stopBackgroundLoop();
    this.stopped = false;

    this.requestSync(initialDelayMs);

    this.fallbackTimer = setInterval(() => this.requestSync(0), fallbackIntervalMs);
    this.fallbackTimer.unref?.();

    if (!this.loopActive) {
      this.loopActive = true;
      void this.watchLoop().finally(() => {
        this.loopActive = false;
      });
    }
  }

  stopBackgroundLoop(): void {
    this.stopped = true;
    if (this.fallbackTimer) {
      clearInterval(this.fallbackTimer);
      this.fallbackTimer = null;
    }
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    this.runAbort?.abort();
    this.interruptWatch();
  }

  /** Schedules a (debounced) background sync, e.g. after a local change. No-op if sync is not configured. */
  requestSync(delayMs = LOCAL_CHANGE_DEBOUNCE_MS): void {
    if (this.debounceTimer) {
      if (delayMs > 0) return;
      clearTimeout(this.debounceTimer);
    }
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null;
      void this.syncIfConfigured();
    }, delayMs);
    this.debounceTimer.unref?.();
  }

  /** Must be called after sync-related settings changed (server address, token, proxy). */
  onSettingsChanged(): void {
    this.runAbort?.abort();
    this.interruptWatch();
    if (!this.stopped) this.requestSync(0);
  }

  /** Pushes pending local changes right away (used before the desktop app quits). */
  async flush(timeoutMs = 4_000): Promise<void> {
    const hadPending = this.debounceTimer !== null;
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    const work = hadPending ? this.syncIfConfigured() : (this.queued ?? this.running ?? Promise.resolve(null));
    await Promise.race([
      work.catch(() => null),
      new Promise((resolve) => setTimeout(resolve, timeoutMs).unref?.()),
    ]);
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

  private interruptWatch(): void {
    this.watchAbort?.abort();
    this.wakeSleep?.();
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const timer = setTimeout(done, ms);
      timer.unref?.();
      const self = this;
      function done() {
        clearTimeout(timer);
        if (self.wakeSleep === done) self.wakeSleep = null;
        resolve();
      }
      this.wakeSleep = done;
    });
  }

  /**
   * Long-polls the remote server for changes and runs a sync whenever the remote revision differs from the
   * local pull cursor. Reconnects with exponential backoff and syncs immediately after reconnecting.
   */
  private async watchLoop(): Promise<void> {
    let failures = 0;

    while (!this.stopped) {
      const settings = this.repo.getSettings();
      const baseUrl = normalizeServerUrl(settings.sync_server_url);
      if (!baseUrl) {
        failures = 0;
        await this.sleep(LEGACY_POLL_MS);
        continue;
      }

      const cursor = this.repo.getSyncCursors(baseUrl).pullRev;
      const controller = new AbortController();
      this.watchAbort = controller;

      try {
        const url = new URL(`${baseUrl}/api/sync/wait`);
        url.searchParams.set('since_rev', String(cursor ?? -1));
        url.searchParams.set('timeout_ms', String(LIVE_WAIT_MS));

        const res = await remoteFetch(url.toString(), {
          headers: buildAuthHeaders(settings.sync_token),
          proxyUrl: settings.sync_proxy_url || undefined,
          timeoutMs: LIVE_WAIT_MS + 20_000,
          signal: controller.signal,
        });

        if (res.status === 404) {
          // Remote runs Cardium < 0.2.0 without live sync support: fall back to periodic polling
          await res.body?.cancel().catch(() => undefined);
          if (failures > 0) await this.runSync();
          failures = 0;
          await this.sleep(LEGACY_POLL_MS);
          if (!this.stopped) await this.runSync();
          continue;
        }
        if (!res.ok) {
          await res.body?.cancel().catch(() => undefined);
          throw new Error(`Live sync failed (HTTP ${res.status}).`);
        }

        const data = (await res.json()) as Partial<ChangeWaitResponse>;
        const reconnected = failures > 0;
        failures = 0;
        const latestCursor = this.repo.getSyncCursors(baseUrl).pullRev;
        if (reconnected || latestCursor === null || (typeof data.rev === 'number' && data.rev !== latestCursor)) {
          await this.runSync();
        }
      } catch {
        if (this.stopped) break;
        if (controller.signal.aborted) continue; // settings changed → restart immediately
        failures++;
        const delay = Math.min(MAX_RECONNECT_DELAY_MS, 1_000 * 2 ** Math.min(failures, 5));
        await this.sleep(delay);
      } finally {
        if (this.watchAbort === controller) this.watchAbort = null;
      }
    }
  }

  // ---------- Connection Test ----------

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

  // ---------- Sync Run ----------

  /**
   * Runs a full pull + push cycle. If a sync is already in progress, the call is queued and resolves with
   * the result of the next run (so changes made during a running sync are never lost).
   */
  runSync(): Promise<SyncRunResult> {
    if (!this.running) return this.startRun();
    if (!this.queued) {
      this.queued = this.running
        .catch(() => undefined)
        .then(() => {
          this.queued = null;
          return this.startRun();
        });
    }
    return this.queued;
  }

  private startRun(): Promise<SyncRunResult> {
    const run = this.performSync().finally(() => {
      if (this.running === run) this.running = null;
      try {
        this.onStateChange?.();
      } catch {
        // ignore listener errors
      }
    });
    this.running = run;
    return run;
  }

  private async performSync(): Promise<SyncRunResult> {
    const settings = this.repo.getSettings();
    const baseUrl = normalizeServerUrl(settings.sync_server_url);
    const token = settings.sync_token.trim();

    if (!baseUrl) throw new Error('Sync server address is not configured.');

    const runController = new AbortController();
    this.runAbort = runController;

    const requestOptions = {
      proxyUrl: settings.sync_proxy_url || undefined,
      timeoutMs: settings.sync_timeout_minutes * 60_000,
      signal: runController.signal,
    };

    try {
      const headers = buildAuthHeaders(token);
      const cursors = this.repo.getSyncCursors(baseUrl);

      // Gather local changes (by local change revision) before pulling, so freshly pulled data is not pushed back
      const localRevAtGather = this.repo.getSyncRev();
      const localOutgoing = this.repo.getSyncPullPayload(undefined, cursors.pushRev);

      // 1. Pull remote changes
      const pullUrl = new URL(`${baseUrl}/api/sync/pull`);
      pullUrl.searchParams.set('since_rev', String(cursors.pullRev ?? 0));
      // Legacy timestamp cursor for remote servers older than v0.2.0 (ignored by newer servers)
      if (cursors.pullRev !== null && settings.last_sync_at) {
        pullUrl.searchParams.set('since', settings.last_sync_at);
      }

      const pullRes = await remoteFetch(pullUrl.toString(), { ...requestOptions, headers });
      if (!pullRes.ok) {
        const errBody = await pullRes.text().catch(() => '');
        throw new Error(`Sync pull failed (${pullRes.status}): ${errBody || pullRes.statusText}`);
      }

      let remotePayload = (await pullRes.json()) as SyncPullResponse;
      const remoteSupportsRevs = typeof remotePayload.server_rev === 'number';

      // Remote database was reset/restored (its revision went backwards) → full resync in both directions
      let outgoing: SyncPushRequest = localOutgoing;
      if (remoteSupportsRevs && cursors.pullRev !== null && remotePayload.server_rev! < cursors.pullRev) {
        const fullRes = await remoteFetch(`${baseUrl}/api/sync/pull?since_rev=0`, { ...requestOptions, headers });
        if (!fullRes.ok) throw new Error(`Sync pull failed (${fullRes.status}).`);
        remotePayload = (await fullRes.json()) as SyncPullResponse;
        outgoing = this.repo.getSyncPullPayload(undefined, 0);
      }

      const localRevBeforeApply = this.repo.getSyncRev();
      const pullApplied = this.repo.applySyncBatch({
        folders: remotePayload.folders ?? [],
        tags: remotePayload.tags ?? [],
        contacts: remotePayload.contacts ?? [],
        history: remotePayload.history ?? [],
      });
      const localRevAfterApply = this.repo.getSyncRev();

      let nextPullRev: number | null = remoteSupportsRevs ? remotePayload.server_rev! : null;
      if (nextPullRev !== null) this.repo.setSyncCursors(baseUrl, { pullRev: nextPullRev });

      // 2. Push local changes
      let pushedCounts: SyncCounts = { ...EMPTY_COUNTS };
      if (hasRecords(outgoing)) {
        const pushRes = await remoteFetch(`${baseUrl}/api/sync/push`, {
          ...requestOptions,
          method: 'POST',
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            folders: outgoing.folders ?? [],
            tags: outgoing.tags,
            contacts: outgoing.contacts,
            history: outgoing.history,
          } satisfies SyncPushRequest),
        });

        if (!pushRes.ok) {
          const errBody = await pushRes.text().catch(() => '');
          throw new Error(`Sync push failed (${pushRes.status}): ${errBody || pushRes.statusText}`);
        }

        const pushJson = (await pushRes.json()) as SyncPushResponse;
        pushedCounts = { ...EMPTY_COUNTS, ...pushJson.applied };

        // Nothing else changed on the remote between our pull and push → skip pulling our own changes back
        if (
          nextPullRev !== null &&
          typeof pushJson.server_rev === 'number' &&
          pushJson.server_rev_before === nextPullRev
        ) {
          nextPullRev = pushJson.server_rev;
        }
      }

      // Records applied from the pull need no echo push, unless local edits happened while we were waiting
      const nextPushRev = localRevBeforeApply === localRevAtGather ? localRevAfterApply : localRevAtGather;
      this.repo.setSyncCursors(baseUrl, { pullRev: nextPullRev, pushRev: nextPushRev });

      const syncedAt = remoteSupportsRevs ? new Date().toISOString() : remotePayload.server_time || new Date().toISOString();
      this.repo.updateSettings({
        last_sync_at: syncedAt,
        last_sync_status: 'success',
        last_sync_error: null,
      });

      return { synced_at: syncedAt, pulled: pullApplied.applied, pushed: pushedCounts };
    } catch (err) {
      if (!runController.signal.aborted) {
        const message = err instanceof Error ? err.message : String(err);
        this.repo.updateSettings({ last_sync_status: 'error', last_sync_error: message });
      }
      throw err;
    } finally {
      if (this.runAbort === runController) this.runAbort = null;
    }
  }
}
