import type { Conflict, EntityRecord, Operation } from '../domain/types';
import { db, type SyncState } from './db';

export type Change =
  | { entity: 'request'; record: EntityRecord['request'] }
  | { entity: 'supply'; record: EntityRecord['supply'] }
  | { entity: 'conflict'; record: Conflict };

export interface OperationResult {
  op_id: string;
  outcome: 'applied' | 'partial' | 'conflicted' | 'rejected';
  reason: string | null;
}

/** Everything one exchange with the server brought back, from all its pages. */
export interface Received {
  results: OperationResult[];
  changes: Change[];
  cursor: number;
}

export async function getSyncState(): Promise<SyncState | null> {
  const row = await db.meta.get('sync');
  return row?.key === 'sync' ? row.value : null;
}

/** The oldest operations, in the order they were made. */
export async function nextBatch(size: number): Promise<Operation[]> {
  const queued = await db.ops.orderBy('localSeq').limit(size).toArray();
  return queued.map((queuedOp) => {
    const { localSeq, ...op } = queuedOp; // localSeq has no meaning outside this browser.
    void localSeq;
    return op;
  });
}

/**
 * One transaction, because every step depends on the others. If operations were removed
 * without storing the records, the person's edit would vanish from the screen. If the
 * cursor moved without storing the changes, they would never be sent again.
 */
export async function storeReceived(sent: Operation[], received: Received): Promise<void> {
  await db.transaction(
    'rw',
    [db.serverRecords, db.conflicts, db.ops, db.rejected, db.meta],
    async () => {
      for (const change of received.changes) {
        if (change.entity === 'conflict') {
          await db.conflicts.put(change.record);
        } else {
          const { entity, record } = change;
          await db.serverRecords.put({ entity, id: record.id, record });
        }
      }

      const results = new Map(received.results.map((result) => [result.op_id, result]));
      for (const op of sent) {
        const result = results.get(op.op_id);
        if (result?.outcome !== 'rejected') continue;
        await db.rejected.put({ op_id: op.op_id, op, reason: result.reason ?? 'No reason given' });
      }
      // Only what the server answered for. Edits made during the sync stay in the queue.
      await db.ops.filter((op) => results.has(op.op_id)).delete();

      const value = { cursor: received.cursor, lastSyncedAt: new Date().toISOString() };
      await db.meta.put({ key: 'sync', value });
    },
  );
}
