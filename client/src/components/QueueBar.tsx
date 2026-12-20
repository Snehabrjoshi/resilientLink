import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/db';
import { useOnline } from './useOnline';

const ACTIONS = { create: 'Created', update: 'Edited', delete: 'Deleted' } as const;

export function QueueBar() {
  const online = useOnline();
  const ops = useLiveQuery(() => db.ops.orderBy('localSeq').toArray());
  if (!ops) return null;

  const waiting = ops.length === 1 ? '1 change' : `${ops.length || 'No'} changes`;

  return (
    <section className="queue-bar" aria-label="Sync status">
      <p role="status">
        <strong>{online ? 'Online' : 'Offline'}</strong> · {waiting} waiting to sync
      </p>
      {ops.length > 0 && (
        <details>
          <summary>Show waiting changes</summary>
          <ol>
            {ops.map((op) => (
              <li key={op.op_id}>
                {ACTIONS[op.type]} a {op.entity}
                {op.type === 'update' && `: ${Object.keys(op.payload).join(', ').replaceAll('_', ' ')}`}{' '}
                <time dateTime={op.created_at}>{new Date(op.created_at).toLocaleString()}</time>
              </li>
            ))}
          </ol>
        </details>
      )}
    </section>
  );
}
