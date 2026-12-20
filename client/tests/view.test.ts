import { describe, expect, it } from 'vitest';
import type { Operation, SupplyFields, SupplyRecord } from '../src/domain/types';
import { changedFields, viewAll, viewRecord } from '../src/domain/view';

const fields: SupplyFields = {
  name: 'Cots',
  unit: 'cots',
  quantity_available: 40,
  coords: { lat: 1, lng: 2 },
  location_text: 'School gym',
  notes: '',
};

function serverCopy(overrides: Partial<SupplyRecord> = {}): SupplyRecord {
  return {
    ...fields,
    id: 's1',
    version: 3,
    updated_at: '2026-01-01T00:00:00Z',
    deleted: false,
    ...overrides,
  };
}

function op(type: Operation['type'], payload: Partial<SupplyFields>, minute = 1): Operation {
  return {
    op_id: `op-${minute}`,
    device_id: 'device',
    actor: 'Maya',
    entity: 'supply',
    entity_id: 's1',
    type,
    payload,
    base_version: 0,
    created_at: `2026-01-02T00:0${minute}:00Z`,
  };
}

describe('viewRecord', () => {
  it('shows a record that was created offline', () => {
    const view = viewRecord<'supply'>(undefined, [op('create', fields)]);
    expect(view?.record).toMatchObject({ ...fields, id: 's1', version: 0, deleted: false });
    expect(view?.pendingCount).toBe(1);
  });

  it('applies repeated edits in order', () => {
    const view = viewRecord<'supply'>(undefined, [
      op('create', fields, 1),
      op('update', { quantity_available: 30, notes: 'blue' }, 2),
      op('update', { quantity_available: 20 }, 3),
    ]);
    expect(view?.record).toMatchObject({ quantity_available: 20, notes: 'blue' });
    expect(view?.pendingCount).toBe(3);
  });

  it('marks a deleted record', () => {
    expect(viewRecord<'supply'>(serverCopy(), [op('delete', {})])?.record.deleted).toBe(true);
  });

  it('keeps pending edits over a newer server copy, without changing that copy', () => {
    const copy = serverCopy({ version: 9, quantity_available: 12, notes: 'from server' });
    const view = viewRecord<'supply'>(copy, [op('update', { quantity_available: 35 })]);
    expect(view?.record).toMatchObject({
      quantity_available: 35,
      notes: 'from server',
      version: 9,
    });
    expect(copy.quantity_available).toBe(12);
  });

  it('keeps a record deleted on the server deleted, even with a pending edit', () => {
    const view = viewRecord<'supply'>(serverCopy({ deleted: true }), [op('update', { notes: 'x' })]);
    expect(view?.record.deleted).toBe(true);
  });

  it('shows nothing for an edit to an unknown record', () => {
    expect(viewRecord<'supply'>(undefined, [op('update', { notes: 'x' })])).toBeUndefined();
  });
});

describe('viewAll', () => {
  it('leaves out deleted records and other entities, newest edit first', () => {
    const copies = [
      serverCopy(),
      serverCopy({ id: 's2', updated_at: '2026-01-05T00:00:00Z' }),
      serverCopy({ id: 's3', deleted: true }),
    ];
    const other = { ...op('create', {}), entity: 'request' as const, entity_id: 'r1' };
    const views = viewAll('supply', copies, [other, op('update', { notes: 'x' })]);
    expect(views.map((v) => [v.record.id, v.pendingCount])).toEqual([
      ['s2', 0],
      ['s1', 1],
    ]);
  });
});

describe('changedFields', () => {
  it('returns only what differs', () => {
    expect(changedFields(fields, { ...fields, notes: 'new' })).toEqual({ notes: 'new' });
  });

  it('treats coordinates as one field', () => {
    expect(changedFields(fields, { ...fields, coords: { lat: 1, lng: 2 } })).toEqual({});
    expect(changedFields(fields, { ...fields, coords: { lat: 1, lng: 5 } })).toEqual({
      coords: { lat: 1, lng: 5 },
    });
    expect(changedFields(fields, { ...fields, coords: null })).toEqual({ coords: null });
  });
});
