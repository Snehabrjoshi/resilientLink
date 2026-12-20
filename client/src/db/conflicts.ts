import type { Conflict, EntityRecord } from '../domain/types';
import { db } from './db';

/** A conflict and the server copy of its record, read together so they belong together. */
export interface ConflictView {
  conflict: Conflict;
  record: EntityRecord['request'] | EntityRecord['supply'];
}

export function listOpenConflicts(): Promise<Conflict[]> {
  return db.conflicts.where({ status: 'open' }).sortBy('created_at');
}

export async function listOpenConflictViews(): Promise<ConflictView[]> {
  return db.transaction('r', db.conflicts, db.serverRecords, async () => {
    const views = await Promise.all((await listOpenConflicts()).map(withRecord));
    return views.filter((view) => view !== null);
  });
}

/** Null if this device has not received such a conflict. */
export async function getConflictView(id: string): Promise<ConflictView | null> {
  return db.transaction('r', db.conflicts, db.serverRecords, async () => {
    const conflict = await db.conflicts.get(id);
    return conflict ? withRecord(conflict) : null;
  });
}

async function withRecord(conflict: Conflict): Promise<ConflictView | null> {
  const row = await db.serverRecords.get([conflict.entity, conflict.entity_id]);
  return row ? { conflict, record: row.record } : null;
}
