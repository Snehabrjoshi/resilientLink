import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { RecordCard } from '../../components/RecordCard';
import { deleteRecord, listRecords } from '../../db/records';
import type { SupplyRecord } from '../../domain/types';
import { SupplyForm } from './SupplyForm';

export function SupplyList() {
  const views = useLiveQuery(() => listRecords('supply'));
  const [editing, setEditing] = useState<SupplyRecord | 'new' | null>(null);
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
        {views.map(({ record, pendingCount }) => (
          <RecordCard
            key={record.id}
            title={record.name}
            record={record}
            pendingCount={pendingCount}
            onEdit={() => setEditing(record)}
            onDelete={() => deleteRecord('supply', record)}
          >
            <p>
              <strong>{record.quantity_available}</strong> {record.unit} left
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
