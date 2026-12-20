import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { RecordCard } from '../../components/RecordCard';
import { deleteRecord, listRecords } from '../../db/records';
import { KINDS, STATUSES, URGENCIES, type RequestRecord } from '../../domain/types';
import { RequestForm } from './RequestForm';

const FILTERS = { urgency: URGENCIES, status: STATUSES, kind: KINDS } as const;
const FILTER_LABELS = { urgency: 'Urgency', status: 'Status', kind: 'Need' } as const;
type Filter = keyof typeof FILTERS;

export function RequestList() {
  const views = useLiveQuery(() => listRecords('request'));
  const [editing, setEditing] = useState<RequestRecord | 'new' | null>(null);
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
        {visible.map(({ record, pendingCount }) => (
          <RecordCard
            key={record.id}
            title={`${record.kind} for ${record.people_count}`}
            record={record}
            pendingCount={pendingCount}
            onEdit={() => setEditing(record)}
            onDelete={() => deleteRecord('request', record)}
          >
            <p>
              Urgency: <strong>{record.urgency}</strong> · Status: <strong>{record.status}</strong>
            </p>
            {record.assigned_to && <p>Assigned to: {record.assigned_to}</p>}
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
