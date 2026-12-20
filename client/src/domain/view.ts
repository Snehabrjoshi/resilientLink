import type { Entity, EntityFields, EntityRecord, Operation } from './types';

/** What the user sees: the server copy with this device's unsynced changes on top. */
export interface RecordView<E extends Entity> {
  record: EntityRecord[E];
  pendingCount: number;
  /** The base_version for an edit or delete made from this view. See viewRecord. */
  baseVersion: number;
}

/**
 * Applies pending operations, oldest first, over the last server copy.
 *
 * record.version is always that of the server copy, but it is not always safe as a
 * base_version. A pending edit can hide a newer server value: the screen shows this
 * device's 35 while the server copy underneath has moved on to 10. So while operations
 * are pending, baseVersion is that of the oldest one, from before anything was hidden.
 */
export function viewRecord<E extends Entity>(
  serverCopy: EntityRecord[E] | undefined,
  pendingOps: Operation[],
): RecordView<E> | undefined {
  let record = serverCopy;

  for (const op of pendingOps) {
    if (op.type === 'create') {
      const fields = op.payload as EntityFields[E];
      record = {
        ...fields,
        id: op.entity_id,
        version: 0,
        updated_at: op.created_at,
        deleted: false,
      } as unknown as EntityRecord[E];
    } else if (record && op.type === 'update') {
      record = { ...record, ...op.payload, updated_at: op.created_at };
    } else if (record && op.type === 'delete') {
      record = { ...record, deleted: true, updated_at: op.created_at };
    }
  }

  return (
    record && {
      record,
      pendingCount: pendingOps.length,
      baseVersion: pendingOps[0]?.base_version ?? record.version,
    }
  );
}

/** Every record of one entity that is not deleted, most recently edited first. */
export function viewAll<E extends Entity>(
  entity: E,
  serverCopies: EntityRecord[E][],
  pendingOps: Operation[],
): RecordView<E>[] {
  const serverById = new Map(serverCopies.map((copy) => [copy.id, copy]));
  const opsById = new Map<string, Operation[]>();
  for (const op of pendingOps) {
    if (op.entity !== entity) continue;
    opsById.set(op.entity_id, [...(opsById.get(op.entity_id) ?? []), op]);
  }

  const ids = new Set([...serverById.keys(), ...opsById.keys()]);
  return [...ids]
    .map((id) => viewRecord<E>(serverById.get(id), opsById.get(id) ?? []))
    .filter((view) => view !== undefined)
    .filter((view) => !view.record.deleted)
    .sort((a, b) => b.record.updated_at.localeCompare(a.record.updated_at));
}

/** The fields whose values differ. Coordinates count as a single field. */
export function changedFields<T extends object>(before: T, after: T): Partial<T> {
  const changes: Partial<T> = {};
  for (const field of Object.keys(after) as (keyof T)[]) {
    if (!sameValue(before[field], after[field])) changes[field] = after[field];
  }
  return changes;
}

function sameValue(a: unknown, b: unknown): boolean {
  if (isCoords(a) && isCoords(b)) return a.lat === b.lat && a.lng === b.lng;
  return a === b;
}

function isCoords(value: unknown): value is { lat: number; lng: number } {
  return typeof value === 'object' && value !== null && 'lat' in value && 'lng' in value;
}
