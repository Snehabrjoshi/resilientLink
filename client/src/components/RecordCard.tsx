import type { ReactNode } from 'react';
import type { Coords } from '../domain/types';

interface Props {
  title: string;
  record: { location_text: string; coords: Coords | null; notes: string; updated_at: string };
  pendingCount: number;
  onEdit: () => void;
  onDelete: () => Promise<void>;
  children?: ReactNode;
}

export function RecordCard({ title, record, pendingCount, onEdit, onDelete, children }: Props) {
  async function confirmDelete() {
    if (!window.confirm(`Delete "${title}"?`)) return;
    try {
      await onDelete();
    } catch {
      window.alert('This delete could not be saved on this device. Nothing was recorded.');
    }
  }

  return (
    <li className="card">
      <h2>{title}</h2>
      {pendingCount > 0 && <p className="pending">Waiting to sync</p>}
      {children}
      {record.location_text && <p>Location: {record.location_text}</p>}
      {record.coords && (
        <p>
          Coordinates: {record.coords.lat}, {record.coords.lng}
        </p>
      )}
      {record.notes && <p className="notes">{record.notes}</p>}
      <p className="hint">Last edited {new Date(record.updated_at).toLocaleString()}</p>
      <div className="actions">
        <button type="button" aria-label={`Edit ${title}`} onClick={onEdit}>
          Edit
        </button>
        <button type="button" aria-label={`Delete ${title}`} onClick={confirmDelete}>
          Delete
        </button>
      </div>
    </li>
  );
}
