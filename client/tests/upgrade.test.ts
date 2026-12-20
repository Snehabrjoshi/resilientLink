import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { expect, it } from 'vitest';
import { db } from '../src/db/db';
import { getIdentity } from '../src/db/identity';

it('keeps the name and the queue of a browser that used the first version', async () => {
  // The schema exactly as milestone 1 shipped it.
  const old = new Dexie('resilientlink');
  old.version(1).stores({
    serverRecords: '[entity+id], entity',
    ops: '++localSeq, entity',
    meta: 'key',
  });
  const identity = { deviceId: 'd1', actor: 'Maya' };
  const op = { op_id: 'o1', entity: 'supply', entity_id: 's1', type: 'create', payload: {} };
  await old.table('meta').put({ key: 'identity', value: identity });
  await old.table('ops').add(op);
  old.close();

  expect(await getIdentity()).toEqual(identity);
  expect(await db.ops.toArray()).toEqual([{ ...op, localSeq: 1 }]);
  expect(db.tables.map((table) => table.name)).toContain('conflicts');
});
