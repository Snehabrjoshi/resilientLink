import { PlaceAndNotesFields, SelectField } from '../../components/fields';
import { RecordForm } from '../../components/RecordForm';
import { createRecord, updateRecord } from '../../db/records';
import { parseRequest } from '../../domain/parse';
import { KINDS, STATUSES, URGENCIES } from '../../domain/types';
import type { RecordView } from '../../domain/view';

interface Props {
  /** The view as it was when Edit was pressed, including its baseVersion. Absent for a new request. */
  shown?: RecordView<'request'>;
  onClose: () => void;
}

export function RequestForm({ shown, onClose }: Props) {
  const record = shown?.record;
  return (
    <RecordForm
      title={shown ? 'Edit request' : 'New request'}
      parse={parseRequest}
      save={(fields) =>
        shown ? updateRecord('request', shown, fields) : createRecord('request', fields)
      }
      onClose={onClose}
    >
      <SelectField label="Need" name="kind" options={KINDS} defaultValue={record?.kind ?? 'water'} />
      <label>
        Number of people
        <input name="people_count" inputMode="numeric" defaultValue={record?.people_count ?? 1} />
      </label>
      <SelectField
        label="Urgency"
        name="urgency"
        options={URGENCIES}
        defaultValue={record?.urgency ?? 'medium'}
      />
      <SelectField
        label="Status"
        name="status"
        options={STATUSES}
        defaultValue={record?.status ?? 'open'}
      />
      <label>
        Assigned to
        <input name="assigned_to" defaultValue={record?.assigned_to ?? ''} />
      </label>
      <PlaceAndNotesFields record={record} />
    </RecordForm>
  );
}
