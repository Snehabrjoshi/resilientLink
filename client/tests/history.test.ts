import { describe, expect, it } from 'vitest';
import { recordTitle, showFields, showValue } from '../src/domain/format';
import { alreadyMatched, describeEnding, explainConflict } from '../src/domain/history';
import type { AuditOperation, Conflict } from '../src/domain/types';
import { parseRoute } from '../src/router';

function logged(op_id: string, changes: Partial<AuditOperation>): AuditOperation {
  return {
    op_id,
    type: 'update',
    actor: op_id,
    device_id: op_id,
    base_version: 1,
    created_at: null,
    received_at: '2026-01-01T00:00:00.000Z',
    payload: {},
    outcome: 'applied',
    reason: null,
    field_changes: {},
    result_version: null,
    conflict_ids: [],
    resolves_conflict_id: null,
    ...changes,
  };
}

const quantity = (from: number | null, to: number) => ({ quantity_available: { from, to } });

/** 40, then Maya's 20 lands, then Sam's 5 conflicts, then Lee's edits land. */
const log = [
  logged('created', { type: 'create', field_changes: quantity(null, 40), result_version: 1 }),
  logged('maya', { field_changes: quantity(40, 20), result_version: 2 }),
  logged('sam', { payload: { quantity_available: 5 }, outcome: 'conflicted', conflict_ids: ['c'] }),
  logged('lee-notes', { field_changes: { notes: { from: '', to: 'x' } }, result_version: 3 }),
  logged('lee', { base_version: 3, field_changes: quantity(20, 18), result_version: 4 }),
];

const conflict: Conflict = {
  id: 'c',
  entity: 'supply',
  entity_id: 's1',
  field: 'quantity_available',
  base_value: 40,
  incoming_value: 5,
  incoming_op_id: 'sam',
  incoming_actor: 'Sam',
  incoming_device_id: 'sam',
  current_op_id: 'maya',
  status: 'open',
  resolution: null,
  resolved_by: null,
  resolved_op_id: null,
  created_at: '2026-01-01T00:00:00.000Z',
  resolved_at: null,
};

describe('explainConflict', () => {
  it('names who wrote each value', () => {
    const found = explainConflict(conflict, 3, log)!;
    expect([found.start?.op_id, found.incoming.op_id, found.current.op_id]).toEqual([
      'created',
      'sam',
      'maya',
    ]);
  });

  it('names the latest writer, who is not always the one the conflict began with', () => {
    expect(explainConflict(conflict, 4, log)?.current.op_id).toBe('lee');
  });

  it('for a stale delete, lists what its author had not seen', () => {
    const stale = { ...conflict, field: 'deleted', base_value: false, incoming_value: true };
    const found = explainConflict(stale, 3, log)!;
    expect(found.start).toBeUndefined();
    expect(found.current.op_id).toBe('lee-notes');
    expect(found.missed.map((op) => op.op_id)).toEqual(['maya', 'lee-notes']);
  });

  it('gives nothing until the log holds the incoming operation', () => {
    expect(explainConflict(conflict, 2, log.slice(0, 2))).toBeNull();
  });
});

describe('alreadyMatched', () => {
  it('lists only fields that neither changed nor conflicted', () => {
    const op = logged('op', {
      payload: { notes: 'x', urgency: 'low', quantity_available: 5 },
      field_changes: { notes: { from: '', to: 'x' } },
      conflict_ids: ['c'],
    });
    expect(alreadyMatched(op, [conflict])).toEqual(['urgency']);
    expect(alreadyMatched({ ...op, outcome: 'rejected' }, [])).toEqual([]);
  });

  it('lists nothing for an edit to a deleted record, which is one conflict as a whole', () => {
    const op = logged('op', { payload: { notes: 'x' }, conflict_ids: ['c'] });
    expect(alreadyMatched(op, [{ ...conflict, field: 'deleted' }])).toEqual([]);
  });
});

it('describes every way a conflict can end', () => {
  const ending = (changes: Partial<Conflict>) => describeEnding({ ...conflict, ...changes }, log);
  expect(ending({})).toBeNull();
  const resolved = { status: 'resolved', resolved_by: 'Lee' } as const;
  expect(ending({ ...resolved, resolution: 'incoming' })).toContain("Lee, who chose Sam's side");
  expect(ending({ ...resolved, resolution: 'current' })).toContain('kept what the server had');
  expect(ending({ ...resolved, resolution: 'custom' })).toContain('another value');
  const closed = { resolved_op_id: 'lee' } as const;
  expect(ending({ ...closed, status: 'superseded_by_edit' })).toContain('later edit');
  expect(ending({ ...closed, status: 'superseded_by_delete' })).toContain('deleted by lee');
});

it('shows values as words', () => {
  expect([null, '', 0, false, true].map(showValue)).toEqual([
    'none',
    'none',
    '0',
    'not deleted',
    'deleted',
  ]);
  expect(showValue({ lat: 1, lng: 2 })).toBe('1, 2');
  expect(showFields({ quantity_available: 5, assigned_to: null })).toBe(
    'quantity left: 5; assigned to: none',
  );
  expect(recordTitle('request', { kind: 'water', people_count: 4 } as never)).toBe('water for 4');
});

it('reads the page from the address, and falls back to requests', () => {
  expect(parseRoute('#conflicts')).toEqual({ page: 'conflicts' });
  expect(parseRoute('#conflicts/c1')).toEqual({ page: 'conflict', id: 'c1' });
  expect(parseRoute('#history/supply/s1')).toEqual({ page: 'history', entity: 'supply', id: 's1' });
  for (const unknown of ['', '#nope', '#history/shelter/s1', '#history/supply']) {
    expect(parseRoute(unknown)).toEqual({ page: 'requests' });
  }
});
