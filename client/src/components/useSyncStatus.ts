import { useSyncExternalStore } from 'react';
import { syncLoop, type SyncResult } from '../sync/loop';

export function useSyncStatus() {
  const { lastResult, syncing } = useSyncExternalStore(syncLoop.subscribe, syncLoop.getStatus);
  return {
    label: connectionLabel(lastResult, navigator.onLine),
    online: lastResult === 'succeeded',
    syncing,
  };
}

/**
 * Only a successful sync proves there is a connection. The browser's own flag can say
 * online while the server is stopped, and offline while a server on this computer works,
 * so it only helps to explain why there has been no success.
 */
export function connectionLabel(lastResult: SyncResult, browserOnline: boolean): string {
  if (lastResult === 'succeeded') return 'Online';
  if (!browserOnline) return 'Offline';
  return lastResult === 'failed' ? 'Cannot sync with the server' : 'Connecting';
}
