import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { RecordCard } from '../../components/RecordCard';
import { deleteRecord, listRecords } from '../../db/records';
import { KINDS, STATUSES, URGENCIES } from '../../domain/types';
import type { RecordView } from '../../domain/view';
import { RequestForm } from './RequestForm';

const FILTERS = { urgency: URGENCIES, status: STATUSES, kind: KINDS } as const;
const FILTER_LABELS = { urgency: 'Urgency', status: 'Status', kind: 'Need' } as const;
type Filter = keyof typeof FILTERS;

export function RequestList() {
  const views = useLiveQuery(() => listRecords('request'));
  const [editing, setEditing] = useState<RecordView<'request'> | 'new' | null>(null);
  const [filters, setFilters] = useState<Record<Filter, string>>({
    urgency: '',
    status: '',
    kind: '',
  });
  if (!views) return null;

  const names = Object.keys(FILTERS) as Filter[];
  const visible = views.filter(({ record }) =>
    names.every((name) => !filters[name] || record[name] === filters[name]),
  );

  return (
    <>
      <div className="page-title">
        <h1>Requests</h1>
        <button type="button" className="primary" onClick={() => setEditing('new')}>
          New request
        </button>
      </div>

      <fieldset>
        <legend>Filter requests</legend>
        {names.map((name) => (
          <label key={name}>
            {FILTER_LABELS[name]}
            <select
              value={filters[name]}
              onChange={(event) => setFilters({ ...filters, [name]: event.target.value })}
            >
              <option value="">any</option>
              {FILTERS[name].map((option) => (
                <option key={option}>{option}</option>
              ))}
            </select>
          </label>
        ))}
      </fieldset>

      {visible.length === 0 && (
        <p>{views.length === 0 ? 'No requests yet.' : 'No requests match these filters.'}</p>
      )}
      <ul className="cards">
        {visible.map((view) => (
          <RecordCard
            key={view.record.id}
            title={`${view.record.kind} for ${view.record.people_count}`}
            record={view.record}
            pendingCount={view.pendingCount}
            onEdit={() => setEditing(view)}
            onDelete={() => deleteRecord('request', view)}
          >
            <p>
              Urgency: <strong>{view.record.urgency}</strong> · Status: <strong>{view.record.status}</strong>
            </p>
            {view.record.assigned_to && <p>Assigned to: {view.record.assigned_to}</p>}
          </RecordCard>
        ))}
      </ul>

      {editing && (
        <RequestForm
          shown={editing === 'new' ? undefined : editing}
          onClose={() => setEditing(null)}
        />
      )}
    </>
  );
}
