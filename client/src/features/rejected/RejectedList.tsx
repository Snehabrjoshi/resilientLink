import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../../db/db';
import { showFields, showTime } from '../../domain/format';

const ACTIONS = { create: 'New', update: 'Edit of a', delete: 'Deletion of a' } as const;

export function RejectedList() {
  const rejected = useLiveQuery(() => db.rejected.toArray());
  if (!rejected) return null;
  const newestFirst = rejected.sort((a, b) => b.op.created_at.localeCompare(a.op.created_at));
  return (
    <>
      <h1>Rejected changes</h1>
      <p>
        The server could never accept these, so they were not applied and will not be sent again.
        What you entered is kept here until you dismiss it.
      </p>
      {newestFirst.length === 0 && <p>No rejected changes.</p>}
      <ul className="cards">
        {newestFirst.map(({ op_id, op, reason }) => (
          <li key={op_id} className="card">
            <h2>
              {ACTIONS[op.type]} {op.entity}
            </h2>
            <p>
              <strong>Reason:</strong> {reason}
            </p>
            {op.type !== 'delete' && <p>What you entered: {showFields(op.payload)}</p>}
            <p className="hint">Made {showTime(op.created_at)}</p>
            <div className="actions">
              <button type="button" onClick={() => db.rejected.delete(op_id)}>
                Dismiss
              </button>
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}
