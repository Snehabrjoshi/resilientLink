import { useLiveQuery } from 'dexie-react-hooks';
import { useAudit } from '../../components/useAudit';
import { getIdentity } from '../../db/identity';
import { fieldLabel, showTime, showValue } from '../../domain/format';
import { alreadyMatched, describeEnding } from '../../domain/history';
import type { Audit, AuditOperation, Conflict, Entity } from '../../domain/types';
import { conflictLink } from '../../router';

const ACTIONS = {
  create: 'created it',
  update: 'edited it',
  delete: 'deleted it',
  resolve: 'resolved a conflict',
} as const;
const OUTCOMES = {
  applied: 'Applied',
  partial: 'Partly applied',
  conflicted: 'Not applied: conflict',
  rejected: 'Rejected',
} as const;

export function HistoryScreen({ entity, id }: { entity: Entity; id: string }) {
  const { audit, failed } = useAudit(entity, id);
  const deviceId = useLiveQuery(getIdentity)?.deviceId;
  return (
    <>
      <h1>History</h1>
      <p>
        Every change the server received for this {entity}, oldest first. Names are not verified.
      </p>
      {failed && (
        <p role="alert">
          {audit
            ? 'The server cannot be reached, so this may be out of date.'
            : 'The history is kept on the server. It needs a connection.'}
        </p>
      )}
      {!audit && !failed && <p>Loading.</p>}
      {audit?.operations.length === 0 && <p>The server has not received this {entity} yet.</p>}
      {audit && (
        <ol className="cards">
          {audit.operations.map((op) => (
            <Entry key={op.op_id} op={op} audit={audit} isThisDevice={op.device_id === deviceId} />
          ))}
        </ol>
      )}
    </>
  );
}

interface EntryProps {
  op: AuditOperation;
  audit: Audit;
  isThisDevice: boolean;
}

function Entry({ op, audit, isThisDevice }: EntryProps) {
  const conflicts = audit.conflicts.filter((conflict) => op.conflict_ids.includes(conflict.id));
  return (
    <li className="card">
      <h2>
        {op.actor} {ACTIONS[op.type]}
      </h2>
      <p>
        <strong>{OUTCOMES[op.outcome]}</strong>
        {op.result_version !== null && ` as version ${op.result_version}`}
        {op.reason && `: ${op.reason}`}
      </p>
      {op.type === 'resolve' && <ResolvedChoice op={op} audit={audit} />}
      <ul>
        {Object.entries(op.field_changes).map(([field, { from, to }]) => (
          <li key={field}>
            {fieldLabel(field)}: {op.type !== 'create' && `${showValue(from)} → `}
            {showValue(to)}
          </li>
        ))}
        {alreadyMatched(op, audit.conflicts).map((field) => (
          <li key={field}>
            {fieldLabel(field)}: already {showValue(op.payload[field])}
          </li>
        ))}
        {conflicts.map((conflict) => (
          <li key={conflict.id}>
            <ConflictNote op={op} conflict={conflict} operations={audit.operations} />
          </li>
        ))}
      </ul>
      <p className="hint">
        Device {op.device_id.slice(0, 8)}
        {isThisDevice && ' (this one)'}
        {op.created_at && ` · its clock: ${showTime(op.created_at)}`} · received by the server:{' '}
        {showTime(op.received_at)}
      </p>
    </li>
  );
}

function ResolvedChoice({ op, audit }: { op: AuditOperation; audit: Audit }) {
  const conflict = audit.conflicts.find(({ id }) => id === op.resolves_conflict_id);
  if (!conflict) return null;
  const kept = {
    incoming: `${conflict.incoming_actor}'s side: ${showValue(conflict.incoming_value)}`,
    current: 'what the server already had',
    custom: `another value: ${showValue(op.payload.value)}`,
  };
  return (
    <p>
      For {fieldLabel(conflict.field)}, chose {kept[conflict.resolution!]}
    </p>
  );
}

interface NoteProps {
  op: AuditOperation;
  conflict: Conflict;
  operations: AuditOperation[];
}

function ConflictNote({ op, conflict, operations }: NoteProps) {
  const sent =
    conflict.field !== 'deleted'
      ? op.payload[conflict.field]
      : op.type === 'delete' || op.payload;
  const ending = describeEnding(conflict, operations);
  return (
    <>
      {fieldLabel(conflict.field)}: {showValue(sent)} was not applied, because another device had
      changed the record.{' '}
      {op.op_id !== conflict.incoming_op_id && 'The same device then sent a newer change. '}
      {ending ?? <a href={conflictLink(conflict.id)}>Still open: review</a>}
    </>
  );
}
