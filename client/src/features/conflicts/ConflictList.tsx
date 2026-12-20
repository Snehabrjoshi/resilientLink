import { useLiveQuery } from 'dexie-react-hooks';
import { listOpenConflictViews } from '../../db/conflicts';
import { fieldLabel, recordTitle, showValue } from '../../domain/format';
import { conflictLink } from '../../router';

export function ConflictList() {
  const views = useLiveQuery(listOpenConflictViews);
  if (!views) return null;
  return (
    <>
      <h1>Conflicts</h1>
      <p>
        Two devices changed the same thing without seeing each other's change. The server kept both
        values, and someone has to choose.
      </p>
      {views.length === 0 && <p>No conflicts to resolve.</p>}
      <ul className="cards">
        {views.map(({ conflict, record }) => (
          <li key={conflict.id} className="card">
            <h2>{recordTitle(conflict.entity, record)}</h2>
            <p>
              {conflict.incoming_actor} sent {fieldLabel(conflict.field)}:{' '}
              <strong>{showValue(conflict.incoming_value)}</strong>
            </p>
            <div className="actions">
              <a className="button" href={conflictLink(conflict.id)}>
                Review {fieldLabel(conflict.field)}
              </a>
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}
