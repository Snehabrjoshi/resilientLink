import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { RecordCard } from '../../components/RecordCard';
import { listOpenConflicts } from '../../db/conflicts';
import { deleteRecord, listRecords } from '../../db/records';
import type { RecordView } from '../../domain/view';
import { SupplyForm } from './SupplyForm';

export function SupplyList() {
  const views = useLiveQuery(() => listRecords('supply'));
  const conflicts = useLiveQuery(listOpenConflicts) ?? [];
  const [editing, setEditing] = useState<RecordView<'supply'> | 'new' | null>(null);
  if (!views) return null;

  return (
    <>
      <div className="page-title">
        <h1>Supplies</h1>
        <button type="button" className="primary" onClick={() => setEditing('new')}>
          New supply
        </button>
      </div>

      {views.length === 0 && <p>No supplies yet.</p>}
      <ul className="cards">
        {views.map((view) => (
          <RecordCard
            key={view.record.id}
            entity="supply"
            title={view.record.name}
            record={view.record}
            pendingCount={view.pendingCount}
            conflicts={conflicts}
            onEdit={() => setEditing(view)}
            onDelete={() => deleteRecord('supply', view)}
          >
            <p>
              <strong>{view.record.quantity_available}</strong> {view.record.unit} left
            </p>
          </RecordCard>
        ))}
      </ul>

      {editing && (
        <SupplyForm
          shown={editing === 'new' ? undefined : editing}
          onClose={() => setEditing(null)}
        />
      )}
    </>
  );
}
