import { PlaceAndNotesFields, SelectField } from '../../components/fields';
import { RecordForm } from '../../components/RecordForm';
import { createRecord, updateRecord } from '../../db/records';
import { parseRequest } from '../../domain/parse';
import { KINDS, STATUSES, URGENCIES, type RequestRecord } from '../../domain/types';

interface Props {
  /** The record as it was when Edit was pressed. Absent for a new request. */
  shown?: RequestRecord;
  onClose: () => void;
}

export function RequestForm({ shown, onClose }: Props) {
  return (
    <RecordForm
      title={shown ? 'Edit request' : 'New request'}
      parse={parseRequest}
      save={(fields) =>
        shown ? updateRecord('request', shown, fields) : createRecord('request', fields)
      }
      onClose={onClose}
    >
      <SelectField label="Need" name="kind" options={KINDS} defaultValue={shown?.kind ?? 'water'} />
      <label>
        Number of people
        <input name="people_count" inputMode="numeric" defaultValue={shown?.people_count ?? 1} />
      </label>
      <SelectField
        label="Urgency"
        name="urgency"
        options={URGENCIES}
        defaultValue={shown?.urgency ?? 'medium'}
      />
      <SelectField
        label="Status"
        name="status"
        options={STATUSES}
        defaultValue={shown?.status ?? 'open'}
      />
      <label>
        Assigned to
        <input name="assigned_to" defaultValue={shown?.assigned_to ?? ''} />
      </label>
      <PlaceAndNotesFields record={shown} />
    </RecordForm>
  );
}
