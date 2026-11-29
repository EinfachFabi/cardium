import type { ChangeWaitResponse } from '@cardium/shared';

interface Waiter {
  sinceRev: number;
  sinceVersion: number | undefined;
  settle: (changed: boolean) => void;
}

/**
 * In-process change notifier used for live sync.
 *
 * Remote Cardium instances (`/api/sync/wait`) and the web/desktop UI (`/api/events/wait`) long-poll this hub
 * and are woken up as soon as the local data revision (or, for the UI, the sync status) changes.
 */
export class ChangeHub {
  private readonly getRev: () => number;
  private readonly waiters = new Set<Waiter>();
  private version = 0;
  private closed = false;

  constructor(getRev: () => number) {
    this.getRev = getRev;
  }

  snapshot(changed = false): ChangeWaitResponse {
    return { rev: this.getRev(), version: this.version, changed };
  }

  /** Signals that data or the sync state may have changed and wakes all affected waiters. */
  notify(): void {
    this.version++;
    if (this.waiters.size === 0) return;
    const rev = this.getRev();
    for (const waiter of [...this.waiters]) {
      if (this.isChanged(waiter, rev)) waiter.settle(true);
    }
  }

  /**
   * Resolves immediately if the state already differs from the given cursors, otherwise waits until
   * `notify()` reports a change, the timeout elapses or the abort signal fires.
   */
  wait(sinceRev: number, sinceVersion: number | undefined, timeoutMs: number, signal?: AbortSignal) {
    return new Promise<ChangeWaitResponse>((resolve) => {
      if (this.closed || signal?.aborted) {
        resolve(this.snapshot(false));
        return;
      }

      let timer: ReturnType<typeof setTimeout> | undefined;
      const waiter: Waiter = {
        sinceRev,
        sinceVersion,
        settle: (changed) => {
          if (!this.waiters.delete(waiter)) return;
          if (timer) clearTimeout(timer);
          signal?.removeEventListener('abort', onAbort);
          resolve(this.snapshot(changed));
        },
      };
      const onAbort = () => waiter.settle(false);

      if (this.isChanged(waiter, this.getRev())) {
        resolve(this.snapshot(true));
        return;
      }

      this.waiters.add(waiter);
      timer = setTimeout(() => waiter.settle(false), timeoutMs);
      signal?.addEventListener('abort', onAbort, { once: true });
    });
  }

  /** Releases all pending long-polls (used on shutdown). */
  close(): void {
    this.closed = true;
    for (const waiter of [...this.waiters]) waiter.settle(false);
  }

  private isChanged(waiter: Waiter, rev: number): boolean {
    if (rev !== waiter.sinceRev) return true;
    return waiter.sinceVersion !== undefined && waiter.sinceVersion !== this.version;
  }
}
