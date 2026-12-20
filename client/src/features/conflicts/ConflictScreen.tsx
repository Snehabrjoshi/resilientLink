import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { useAudit } from '../../components/useAudit';
import { useSyncStatus } from '../../components/useSyncStatus';
import { getConflictView, type ConflictView } from '../../db/conflicts';
import { db } from '../../db/db';
import { fieldLabel, recordTitle, showTime, showValue } from '../../domain/format';
import { describeEnding, explainConflict } from '../../domain/history';
import type { AuditOperation } from '../../domain/types';
import { historyLink } from '../../router';
import { CustomValueForm } from './CustomValueForm';
import { useResolve } from './useResolve';

export function ConflictScreen({ id }: { id: string }) {
  const latest = useLiveQuery(() => getConflictView(id), [id]);
  // What the person is looking at. It stays the same while a sync changes the data
  // underneath, as a form does, so nobody can choose a value that appeared a moment ago.
  const [shown, setShown] = useState<ConflictView | null>(null);
  if (latest === undefined) return null;
  if (latest === null) return <p>This device has not received this conflict.</p>;
  if (!shown) setShown(latest);

  if (latest.conflict.status !== 'open') return <ClosedConflict view={latest} />;
  const view = shown ?? latest;
  return (
    <OpenConflict
      key={`${view.record.version} ${view.conflict.incoming_op_id}`} // Newer values start afresh.
      view={view}
      isLatest={shown === null || isSame(shown, latest)}
      onShowLatest={() => setShown(latest)}
    />
  );
}

function isSame(a: ConflictView, b: ConflictView): boolean {
  return (
    a.record.version === b.record.version && a.conflict.incoming_op_id === b.conflict.incoming_op_id
  );
}

interface OpenProps {
  view: ConflictView;
  isLatest: boolean;
  onShowLatest: () => void;
}

function OpenConflict({ view, isLatest, onShowLatest }: OpenProps) {
  const { conflict, record } = view;
  const { audit, failed } = useAudit(conflict.entity, conflict.entity_id);
  const { online } = useSyncStatus();
  const waiting = useLiveQuery(() => db.ops.count());
  const { resolve, state } = useResolve(view);

  const who = audit && explainConflict(conflict, record.version, audit.operations);
  const isDelete = conflict.incoming_value === true;
  const isEditOfDeleted = conflict.field === 'deleted' && !isDelete;
  const current = record[conflict.field as keyof typeof record];

  // In the order the person can do something about them.
  let blocked: string | null = null;
  if (waiting) blocked = 'This device has changes waiting to sync. Sync them first.';
  else if (!online || failed) blocked = 'Resolving needs a connection to the server.';
  else if (!who) blocked = 'Loading who wrote each value.';
  else if (!isLatest) blocked = 'This conflict has changed since you opened it.';
  const disabled = blocked !== null || state.sending || state.saved;

  let currentLabel = `Keep ${who?.current.actor ?? 'the current'}'s value (${showValue(current)})`;
  let incomingLabel = `Keep ${conflict.incoming_actor}'s value (${showValue(conflict.incoming_value)})`;
  if (!who) currentLabel = `Keep the current value (${showValue(current)})`;
  if (isDelete) {
    currentLabel = 'Keep the record';
    incomingLabel = `Delete it, as ${conflict.incoming_actor} asked`;
  } else if (isEditOfDeleted) {
    currentLabel = 'Keep it deleted';
    incomingLabel = `Restore it with ${conflict.incoming_actor}'s changes`;
  }

  return (
    <>
      <h1>
        {recordTitle(conflict.entity, record)}: {fieldLabel(conflict.field)}
      </h1>
      <dl className="versions">
        <Version title="Starting value" value={conflict.base_value} op={who?.start} />
        <Version
          title={`${conflict.incoming_actor}'s ${isEditOfDeleted ? 'changes' : 'value'}, not applied`}
          value={conflict.incoming_value}
          op={who?.incoming}
        />
        <Version
          title="On the server now"
          value={current}
          op={who?.current}
          verb={isDelete ? 'Last changed' : 'Written'}
        />
      </dl>
      {isDelete && who && (
        <>
          <p>{conflict.incoming_actor} had not seen these changes when deleting it:</p>
          <ul>
            {who.missed.flatMap((op) =>
              Object.entries(op.field_changes).map(([field, change]) => (
                <li key={op.op_id + field}>
                  {op.actor} changed {fieldLabel(field)}: {showValue(change.from)} →{' '}
                  {showValue(change.to)}
                </li>
              )),
            )}
          </ul>
        </>
      )}
      {conflict.field === 'quantity_available' && (
        <p>
          If each person took some from the starting amount, neither count is right. Enter what is
          really left.
        </p>
      )}

      <p id="blocked">{state.saved ? '' : blocked}</p>
      {!isLatest && !state.saved && (
        <button type="button" className="primary" onClick={onShowLatest}>
          Show the latest values
        </button>
      )}
      <div className="actions choices">
        <button
          type="button"
          disabled={disabled}
          aria-describedby="blocked"
          onClick={() => resolve('incoming')}
        >
          {incomingLabel}
        </button>
        <button
          type="button"
          disabled={disabled}
          aria-describedby="blocked"
          onClick={() => resolve('current')}
        >
          {currentLabel}
        </button>
      </div>
      {conflict.field !== 'deleted' && (
        <CustomValueForm
          field={conflict.field}
          current={current}
          disabled={disabled}
          onSave={(value) => resolve('custom', value)}
        />
      )}
      {state.problem && <p role="alert">{state.problem}</p>}
      {state.saved && <p role="status">Saved. Getting the result.</p>}
      <a href={historyLink(conflict.entity, conflict.entity_id)}>History of this record</a>
    </>
  );
}

interface VersionProps {
  title: string;
  value: unknown;
  op: AuditOperation | undefined;
  verb?: string;
}

function Version({ title, value, op, verb = 'Written' }: VersionProps) {
  return (
    <div className="card">
      <dt>{title}</dt>
      <dd>
        <strong>{showValue(value)}</strong>
        {op && (
          <span className="hint">
            {verb} by {op.actor}, {showTime(op.created_at ?? op.received_at)}
          </span>
        )}
      </dd>
    </div>
  );
}

function ClosedConflict({ view: { conflict, record } }: { view: ConflictView }) {
  const { audit } = useAudit(conflict.entity, conflict.entity_id);
  return (
    <>
      <h1>
        {recordTitle(conflict.entity, record)}: {fieldLabel(conflict.field)}
      </h1>
      <p role="status">
        This conflict is closed. {describeEnding(conflict, audit?.operations ?? [])}
      </p>
      <p>
        The record now has {fieldLabel(conflict.field)}:{' '}
        <strong>{showValue(record[conflict.field as keyof typeof record])}</strong>
      </p>
      <a href={historyLink(conflict.entity, conflict.entity_id)}>History of this record</a>
      <a href="#conflicts">All open conflicts</a>
    </>
  );
}
