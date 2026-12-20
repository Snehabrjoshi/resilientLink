import type { Entity, EntityFields, EntityRecord, Operation } from '../domain/types';
import { changedFields, viewAll, type RecordView } from '../domain/view';
import { db, type ServerRecord } from './db';
import { getIdentity } from './identity';

export async function listRecords<E extends Entity>(entity: E): Promise<RecordView<E>[]> {
  // One transaction, so a sync cannot remove an op between the two reads.
  return db.transaction('r', db.serverRecords, db.ops, async () => {
    const rows = await db.serverRecords.where({ entity }).toArray();
    const ops = await db.ops.where({ entity }).sortBy('localSeq');
    const copies = (rows as ServerRecord<E>[]).map((row) => row.record);
    return viewAll(entity, copies, ops);
  });
}

export async function createRecord<E extends Entity>(
  entity: E,
  fields: EntityFields[E],
): Promise<void> {
  await enqueue({
    entity,
    entity_id: crypto.randomUUID(),
    type: 'create',
    payload: fields,
    base_version: 0,
  });
}

/**
 * Queues only the fields that differ from `shown`, the record the person was looking at.
 *
 * base_version also comes from `shown`, not from the database. If a sync brings in a
 * newer copy while a form is open, the person has not seen it, and using the newer
 * version would hide that from the server's conflict check.
 */
export async function updateRecord<E extends Entity>(
  entity: E,
  shown: EntityRecord[E],
  fields: EntityFields[E],
): Promise<void> {
  const payload = changedFields<EntityFields[E]>(shown, fields);
  if (Object.keys(payload).length === 0) return;
  await enqueue({
    entity,
    entity_id: shown.id,
    type: 'update',
    payload,
    base_version: shown.version,
  });
}

export async function deleteRecord<E extends Entity>(
  entity: E,
  shown: EntityRecord[E],
): Promise<void> {
  await enqueue({
    entity,
    entity_id: shown.id,
    type: 'delete',
    payload: {},
    base_version: shown.version,
  });
}

type Change = Pick<Operation, 'entity' | 'entity_id' | 'type' | 'payload' | 'base_version'>;

async function enqueue(change: Change): Promise<void> {
  const identity = await getIdentity();
  if (!identity) throw new Error('Cannot save a change before a name is set');
  await db.ops.add({
    ...change,
    op_id: crypto.randomUUID(),
    device_id: identity.deviceId,
    actor: identity.actor,
    created_at: new Date().toISOString(),
  });
}
