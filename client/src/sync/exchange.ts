import { db } from '../db/db';
import { getIdentity } from '../db/identity';
import {
  getSyncState,
  nextBatch,
  storeReceived,
  type Change,
  type OperationResult,
} from '../db/sync';
import type { Operation } from '../domain/types';

const BATCH_SIZE = 100;
// Without a limit, a connection that hangs would hold the sync lock forever.
const TIMEOUT_MS = 30_000;

interface Page {
  results: OperationResult[];
  changes: Change[];
  cursor: number;
  has_more: boolean;
}

/**
 * Sends the whole queue and collects everything new. Throws if any step fails.
 *
 * Stopping at any point is safe. Operations leave the queue only once the server has
 * answered for them, and sending one twice returns the first result.
 */
export async function syncAll(): Promise<void> {
  const identity = await getIdentity();
  if (!identity) return;
  do {
    const ops = await nextBatch(BATCH_SIZE);
    const since = (await getSyncState())?.cursor ?? 0;

    let page = await postSync(identity.deviceId, ops, since);
    const { results } = page;
    const changes = [...page.changes];
    // Collect every page before storing any. Otherwise an acknowledged edit could leave
    // the queue before the record that contains it has arrived.
    while (page.has_more) {
      page = await postSync(identity.deviceId, [], page.cursor);
      changes.push(...page.changes);
    }
    await storeReceived(ops, { results, changes, cursor: page.cursor });
  } while ((await db.ops.count()) > 0);
}

async function postSync(deviceId: string, ops: Operation[], since: number): Promise<Page> {
  const response = await fetch('/sync', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ device_id: deviceId, ops, since }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`The sync server answered ${response.status}`);
  return (await response.json()) as Page;
}
