import { PlaceAndNotesFields } from '../../components/fields';
import { RecordForm } from '../../components/RecordForm';
import { createRecord, updateRecord } from '../../db/records';
import { parseSupply } from '../../domain/parse';
import type { SupplyRecord } from '../../domain/types';

interface Props {
  /** The record as it was when Edit was pressed. Absent for a new supply. */
  shown?: SupplyRecord;
  onClose: () => void;
}

export function SupplyForm({ shown, onClose }: Props) {
  return (
    <RecordForm
      title={shown ? 'Edit supply' : 'New supply'}
      parse={parseSupply}
      save={(fields) =>
        shown ? updateRecord('supply', shown, fields) : createRecord('supply', fields)
      }
      onClose={onClose}
    >
      <label>
        Name
        <input name="name" defaultValue={shown?.name} />
      </label>
      <label>
        Unit
        {/* readOnly, not disabled: a disabled input is left out of the form data. */}
        <input
          name="unit"
          defaultValue={shown?.unit}
          readOnly={Boolean(shown)}
          aria-describedby="unit-help"
        />
      </label>
      <p id="unit-help" className="hint">
        {shown
          ? 'The unit cannot change. To correct it, delete this supply and create a new one.'
          : 'For example boxes or litres. It cannot be changed later.'}
      </p>
      <label>
        Quantity left
        <input
          name="quantity_available"
          inputMode="numeric"
          defaultValue={shown?.quantity_available}
          aria-describedby="quantity-help"
        />
      </label>
      <p id="quantity-help" className="hint">
        Enter how many there are now, not how many you took.
      </p>
      <PlaceAndNotesFields record={shown} />
    </RecordForm>
  );
}
