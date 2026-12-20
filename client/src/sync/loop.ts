import { liveQuery } from 'dexie';
import { db } from '../db/db';
import { backoffMs } from './backoff';
import { syncAll } from './exchange';

const INTERVAL_MS = 15_000;

/** The result of the last attempt. 'unknown' until there is one, and after losing the network. */
export type SyncResult = 'unknown' | 'succeeded' | 'failed';
export interface SyncStatus {
  lastResult: SyncResult;
  syncing: boolean;
}

/** Decides when to sync. What a sync does is in exchange.ts. */
export class SyncLoop {
  private status: SyncStatus = { lastResult: 'unknown', syncing: false };
  private listeners = new Set<() => void>();
  private failures = 0;
  private waitUntil = 0;
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  private requestedAgain = false;

  constructor(private readonly exchange: () => Promise<void>) {}

  /** Syncs now, unless it is waiting after a failure. `skipWait` ignores that wait. */
  request({ skipWait = false } = {}): void {
    if (this.status.syncing) {
      this.requestedAgain = true;
      return;
    }
    if (skipWait || Date.now() >= this.waitUntil) void this.run();
  }

  /** The browser lost its network, so the last success says nothing about now. */
  networkLost(): void {
    this.setStatus({ lastResult: 'unknown' });
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getStatus = (): SyncStatus => this.status;

  private async run(): Promise<void> {
    clearTimeout(this.retryTimer);
    this.requestedAgain = false;
    this.setStatus({ syncing: true });
    let lastResult: SyncResult;
    try {
      await this.exchange();
      lastResult = 'succeeded';
      this.failures = 0;
      this.waitUntil = 0;
    } catch (error) {
      console.warn('Sync failed; it will be retried.', error);
      lastResult = 'failed';
      this.failures += 1;
      const wait = backoffMs(this.failures);
      this.waitUntil = Date.now() + wait;
      this.retryTimer = setTimeout(() => this.request({ skipWait: true }), wait);
    }
    this.setStatus({ syncing: false, lastResult });
    if (this.requestedAgain) this.request();
  }

  private setStatus(change: Partial<SyncStatus>): void {
    this.status = { ...this.status, ...change };
    this.listeners.forEach((listener) => listener());
  }
}

/** Only one tab syncs at a time. The others wait, and then usually find nothing to send. */
export const syncLoop = new SyncLoop(() => navigator.locks.request('resilientlink-sync', syncAll));

/** Starts the automatic triggers. Returns a function that stops them. */
export function startSyncing(loop: SyncLoop = syncLoop): () => void {
  const onOnline = () => loop.request({ skipWait: true });
  const onOffline = () => loop.networkLost();
  window.addEventListener('online', onOnline);
  window.addEventListener('offline', onOffline);
  const timer = setInterval(() => loop.request(), INTERVAL_MS);

  // Fires after every local edit, whichever tab made it.
  let newest = 0;
  const edits = liveQuery(() => db.ops.orderBy('localSeq').last()).subscribe((op) => {
    if (!op || op.localSeq <= newest) return;
    newest = op.localSeq;
    loop.request();
  });

  loop.request();
  return () => {
    window.removeEventListener('online', onOnline);
    window.removeEventListener('offline', onOffline);
    clearInterval(timer);
    edits.unsubscribe();
  };
}
