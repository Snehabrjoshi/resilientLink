import type { ReactNode } from 'react';
import type { Conflict, Coords, Entity } from '../domain/types';
import { historyLink } from '../router';
import { ConflictBadges } from './ConflictBadges';

interface Props {
  entity: Entity;
  title: string;
  record: { id: string; location_text: string; coords: Coords | null; notes: string; updated_at: string };
  pendingCount: number;
  /** Open conflicts on every record. The card picks its own. */
  conflicts: Conflict[];
  onEdit: () => void;
  onDelete: () => Promise<void>;
  children?: ReactNode;
}

export function RecordCard(props: Props) {
  const { entity, title, record, pendingCount, onEdit, onDelete, children } = props;
  const conflicts = props.conflicts.filter(
    (conflict) => conflict.entity === entity && conflict.entity_id === record.id,
  );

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
      <ConflictBadges conflicts={conflicts} />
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
        <a className="button" aria-label={`History of ${title}`} href={historyLink(entity, record.id)}>
          History
        </a>
      </div>
    </li>
  );
}
