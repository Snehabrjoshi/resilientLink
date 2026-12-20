import 'fake-indexeddb/auto';
import { beforeEach, expect, it } from 'vitest';
import { db } from '../src/db/db';
import { getIdentity, saveName } from '../src/db/identity';
import { createRecord, deleteRecord, listRecords, updateRecord } from '../src/db/records';
import type { SupplyFields, SupplyRecord } from '../src/domain/types';

const cots: SupplyFields = {
  name: 'Cots',
  unit: 'cots',
  quantity_available: 40,
  coords: null,
  location_text: '',
  notes: '',
};
const serverCots: SupplyRecord = {
  ...cots,
  id: 's1',
  version: 4,
  updated_at: '2026-01-01T00:00:00Z',
  deleted: false,
};

beforeEach(async () => {
  await Promise.all(db.tables.map((table) => table.clear()));
  await saveName('Maya');
});

it('keeps one device id, even when two tabs save a name at once', async () => {
  await db.meta.clear();
  await Promise.all([saveName('Maya'), saveName('Maya')]);
  const first = await getIdentity();
  await saveName('Sam');
  expect(await getIdentity()).toEqual({ deviceId: first?.deviceId, actor: 'Sam' });
});

it('queues a create, then edits and a delete, in order', async () => {
  await createRecord('supply', cots);
  const created = (await listRecords('supply'))[0]!.record;
  await updateRecord('supply', created, { ...cots, quantity_available: 20 });
  await deleteRecord('supply', created);

  const ops = await db.ops.orderBy('localSeq').toArray();
  expect(ops.map((op) => [op.type, op.base_version])).toEqual([
    ['create', 0],
    ['update', 0],
    ['delete', 0],
  ]);
  expect(ops[1]!.payload).toEqual({ quantity_available: 20 });
  expect(new Set(ops.map((op) => op.op_id)).size).toBe(3);
  expect(new Set(ops.map((op) => op.entity_id)).size).toBe(1);
  expect(await listRecords('supply')).toEqual([]);
});

it('queues nothing when nothing changed', async () => {
  await updateRecord('supply', serverCots, cots);
  expect(await db.ops.count()).toBe(0);
});

it('uses the version the person saw, not one that arrived while the form was open', async () => {
  await db.serverRecords.put({ entity: 'supply', id: 's1', record: serverCots });
  const shown = (await listRecords('supply'))[0]!.record;

  const newer = { ...serverCots, version: 5, quantity_available: 10 };
  await db.serverRecords.put({ entity: 'supply', id: 's1', record: newer });
  await updateRecord('supply', shown, { ...cots, quantity_available: 35 });

  expect(await db.ops.toArray()).toMatchObject([
    { base_version: 4, payload: { quantity_available: 35 } },
  ]);
  // The edit stays in the queue and the server copy is untouched.
  expect((await db.serverRecords.get(['supply', 's1']))?.record).toEqual(newer);
});
