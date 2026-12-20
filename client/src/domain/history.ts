import type { AuditOperation, Conflict } from './types';

/** The operation that gave a field the value it had at `version`. */
export function lastChange(
  operations: AuditOperation[],
  field: string,
  version: number,
): AuditOperation | undefined {
  return operations.findLast((op) => changedBy(op, version) && field in op.field_changes);
}

function changedBy(op: AuditOperation, version: number): boolean {
  return op.result_version !== null && op.result_version <= version;
}

export interface Explanation {
  /** Who wrote the starting value. Absent if nobody did, as for "not deleted". */
  start: AuditOperation | undefined;
  incoming: AuditOperation;
  /** Who wrote the server's value. For a stale delete, who last changed the record. */
  current: AuditOperation;
  /** What other devices changed after the author of the incoming value last looked. */
  missed: AuditOperation[];
}

/**
 * Finds who wrote each value in a conflict. `version` is that of the record on screen, so
 * the names always belong to the values next to them, even if the log has moved on.
 *
 * conflict.current_op_id is not enough: it names the writer at the time of the conflict,
 * and the field can change again while the conflict is open.
 */
export function explainConflict(
  conflict: Conflict,
  version: number,
  operations: AuditOperation[],
): Explanation | null {
  const incoming = operations.find((op) => op.op_id === conflict.incoming_op_id);
  const current =
    conflict.incoming_value === true // A stale delete.
      ? operations.findLast((op) => changedBy(op, version))
      : lastChange(operations, conflict.field, version);
  if (!incoming || !current) return null;
  return {
    incoming,
    current,
    start: lastChange(operations, conflict.field, incoming.base_version),
    missed: operations.filter(
      (op) =>
        changedBy(op, version) &&
        op.result_version! > incoming.base_version &&
        op.device_id !== incoming.device_id,
    ),
  };
}

/** Fields the person sent that already had that value, so nothing had to change. */
export function alreadyMatched(op: AuditOperation, conflicts: Conflict[]): string[] {
  if (op.type !== 'update' || op.outcome === 'rejected') return [];
  const disputed = conflicts.filter((c) => op.conflict_ids.includes(c.id)).map((c) => c.field);
  if (disputed.includes('deleted')) return [];
  return Object.keys(op.payload).filter(
    (field) => !(field in op.field_changes) && !disputed.includes(field),
  );
}

/** How a conflict ended, in words. Null while it is open. */
export function describeEnding(conflict: Conflict, operations: AuditOperation[]): string | null {
  const by = operations.find((op) => op.op_id === conflict.resolved_op_id)?.actor;
  switch (conflict.status) {
    case 'open':
      return null;
    case 'resolved':
      return `Resolved by ${conflict.resolved_by}, who ${CHOICES[conflict.resolution!](conflict)}.`;
    case 'superseded_by_edit':
      return `Closed by a later edit from the same device${by ? ` (${by})` : ''}. Nobody had to choose.`;
    case 'superseded_by_delete':
      return `Closed because the record was deleted${by ? ` by ${by}` : ''}.`;
  }
}

const CHOICES: Record<NonNullable<Conflict['resolution']>, (conflict: Conflict) => string> = {
  incoming: ({ incoming_actor }) => `chose ${incoming_actor}'s side`,
  current: () => 'kept what the server had',
  custom: () => 'entered another value',
};
