import 'fake-indexeddb/auto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { db } from '../src/db/db';
import { saveName } from '../src/db/identity';
import { createRecord, listRecords, updateRecord } from '../src/db/records';
import { getSyncState } from '../src/db/sync';
import type { Operation, SupplyFields } from '../src/domain/types';
import { syncAll } from '../src/sync/exchange';

const cots: SupplyFields = {
  name: 'Cots',
  unit: 'cots',
  quantity_available: 40,
  coords: null,
  location_text: '',
  notes: '',
};

interface Body {
  device_id: string;
  ops: Operation[];
  since: number;
}

/** Stands in for the server. Each call is answered by the next handler, the last one repeating. */
function serverAnswers(...handlers: ((body: Body) => object | Promise<object>)[]): Body[] {
  const bodies: Body[] = [];
  vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
    const body = JSON.parse(init.body as string) as Body;
    const handler = handlers[Math.min(bodies.length, handlers.length - 1)]!;
    bodies.push(body);
    return Response.json({
      results: body.ops.map(({ op_id }) => ({ op_id, outcome: 'applied', reason: null })),
      changes: [],
      cursor: body.since,
      has_more: false,
      ...(await handler(body)),
    });
  });
  return bodies;
}

function serverCopy(id: string, version: number, quantity_available: number) {
  const updated_at = '2026-01-01T00:00:00.000Z';
  const record = { ...cots, id, version, quantity_available, updated_at, deleted: false };
  return { entity: 'supply', record };
}

beforeEach(async () => {
  await Promise.all(db.tables.map((table) => table.clear()));
  await saveName('Maya');
});
afterEach(() => vi.unstubAllGlobals());

it('sends a long queue in ordered batches of 100', async () => {
  await createRecord('supply', cots);
  const shown = (await listRecords('supply'))[0]!;
  for (let n = 0; n < 204; n++) {
    await updateRecord('supply', shown, { ...cots, quantity_available: n + 100 });
  }
  const queued = (await db.ops.orderBy('localSeq').toArray()).map((op) => op.op_id);
  const bodies = serverAnswers(({ since }) => ({ cursor: since + 100 }));
  await syncAll();

  expect(bodies.map((body) => [body.ops.length, body.since])).toEqual([
    [100, 0],
    [100, 100],
    [5, 200],
  ]);
  expect(bodies.flatMap((body) => body.ops.map((op) => op.op_id))).toEqual(queued);
  expect(bodies[0]!.ops[0]).not.toHaveProperty('localSeq');
  expect(await db.ops.count()).toBe(0);
});

it('stores nothing until every page has arrived', async () => {
  await createRecord('supply', cots);
  const { id } = (await listRecords('supply'))[0]!.record;
  serverAnswers(
    () => ({ cursor: 5, has_more: true }),
    () => Promise.reject(new TypeError('connection lost')),
  );
  await expect(syncAll()).rejects.toThrow('connection lost');
  expect(await db.ops.count()).toBe(1);
  expect(await getSyncState()).toBeNull();

  const bodies = serverAnswers(
    () => ({ cursor: 5, has_more: true }),
    () => ({ cursor: 8, changes: [serverCopy(id, 1, 40)] }),
  );
  await syncAll();
  expect(bodies.map((body) => [body.ops.length, body.since])).toEqual([
    [1, 0],
    [0, 5],
  ]);
  expect(await db.ops.count()).toBe(0);
  expect((await getSyncState())?.cursor).toBe(8);
  expect((await listRecords('supply'))[0]).toMatchObject({ baseVersion: 1, pendingCount: 0 });
});

it('keeps an edit made during a sync, and does not claim it saw what that sync brought', async () => {
  const { record } = serverCopy('s1', 4, 40);
  await db.serverRecords.put({ entity: 'supply', id: 's1', record });
  const edit = async (quantity_available: number) => {
    const shown = (await listRecords('supply'))[0]!;
    await updateRecord('supply', shown, { ...cots, quantity_available });
  };
  await edit(35);
  const bodies = serverAnswers(
    async () => {
      await edit(34);
      return { cursor: 9, changes: [serverCopy('s1', 5, 10)] };
    },
    () => ({}),
  );
  await syncAll();
  expect(bodies.map((body) => body.ops.map((op) => [op.payload, op.base_version]))).toEqual([
    [[{ quantity_available: 35 }, 4]],
    [[{ quantity_available: 34 }, 4]],
  ]);
});

it('keeps rejected operations and received conflicts', async () => {
  await createRecord('supply', cots);
  const conflict = { id: 'c1', status: 'open', entity: 'supply', entity_id: 's1' };
  serverAnswers(({ ops }) => ({
    results: [{ op_id: ops[0]!.op_id, outcome: 'rejected', reason: 'name: too short' }],
    changes: [{ entity: 'conflict', record: conflict }],
  }));
  await syncAll();
  expect(await db.ops.count()).toBe(0);
  expect(await db.rejected.toArray()).toMatchObject([
    { reason: 'name: too short', op: { type: 'create', payload: cots } },
  ]);
  expect(await db.conflicts.where({ status: 'open' }).count()).toBe(1);
});

it('treats an error status as a failure and keeps the queue', async () => {
  await createRecord('supply', cots);
  vi.stubGlobal('fetch', async () => new Response('proxy error', { status: 500 }));
  await expect(syncAll()).rejects.toThrow('500');
  expect(await db.ops.count()).toBe(1);
});
