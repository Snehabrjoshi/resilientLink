import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/db';
import { getSyncState } from '../db/sync';
import { fieldLabel } from '../domain/format';
import { syncLoop } from '../sync/loop';
import { useSyncStatus } from './useSyncStatus';

const ACTIONS = { create: 'Created', update: 'Edited', delete: 'Deleted' } as const;

export function QueueBar() {
  const { label, syncing } = useSyncStatus();
  const ops = useLiveQuery(() => db.ops.orderBy('localSeq').toArray());
  const syncState = useLiveQuery(getSyncState);
  const conflicts = useLiveQuery(() => db.conflicts.where({ status: 'open' }).count()) ?? 0;
  const rejected = useLiveQuery(() => db.rejected.count()) ?? 0;
  if (!ops || syncState === undefined) return null;

  const waiting = ops.length === 1 ? '1 change' : `${ops.length || 'No'} changes`;

  return (
    <section className="queue-bar" aria-label="Sync status">
      <div className="sync-line">
        <p role="status">
          <strong>{label}</strong> · {waiting} waiting to sync
        </p>
        <button
          type="button"
          disabled={syncing}
          onClick={() => syncLoop.request({ skipWait: true })}
        >
          Sync now
        </button>
      </div>
      <p className="hint">
        {syncState
          ? `Last synced ${new Date(syncState.lastSyncedAt).toLocaleString()}`
          : 'Not synced yet'}
      </p>
      {conflicts > 0 && (
        <p>
          <a href="#conflicts">
            {conflicts === 1 ? '1 open conflict' : `${conflicts} open conflicts`}
          </a>
          : changes from two devices overlap. The server kept both, and the lists show its
          current value.
        </p>
      )}
      {rejected > 0 && (
        <p>
          <a href="#rejected">
            {rejected === 1 ? '1 change was' : `${rejected} changes were`} rejected
          </a>{' '}
          by the server and not applied.
        </p>
      )}
      {ops.length > 0 && (
        <details>
          <summary>Show waiting changes</summary>
          <ol>
            {ops.map((op) => (
              <li key={op.op_id}>
                {ACTIONS[op.type]} a {op.entity}
                {op.type === 'update' && `: ${Object.keys(op.payload).map(fieldLabel).join(', ')}`}{' '}
                <time dateTime={op.created_at}>{new Date(op.created_at).toLocaleString()}</time>
              </li>
            ))}
          </ol>
        </details>
      )}
    </section>
  );
}
