import { useState, type FormEvent } from 'react';
import { CoordsFields, SelectField } from '../../components/fields';
import { fieldLabel } from '../../domain/format';
import { parseField } from '../../domain/parse';
import { KINDS, STATUSES, URGENCIES, type Coords } from '../../domain/types';

const OPTIONS: Record<string, readonly string[]> = {
  kind: KINDS,
  urgency: URGENCIES,
  status: STATUSES,
};

interface Props {
  field: string;
  current: unknown;
  disabled: boolean;
  onSave: (value: unknown) => void;
}

export function CustomValueForm({ field, current, disabled, onSave }: Props) {
  const [errors, setErrors] = useState<string[]>([]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsed = parseField(field, new FormData(event.currentTarget));
    if (!parsed) return;
    setErrors(parsed.ok ? [] : parsed.errors);
    if (parsed.ok) onSave(parsed.fields);
  }

  const label = `Another value for ${fieldLabel(field)}`;
  const options = OPTIONS[field];
  return (
    <form onSubmit={submit} noValidate>
      {field === 'coords' ? (
        <CoordsFields legend={label} coords={current as Coords | null} />
      ) : options ? (
        <SelectField label={label} name={field} options={options} defaultValue={String(current)} />
      ) : (
        <label>
          {label}
          <input name={field} inputMode={field === 'assigned_to' ? 'text' : 'numeric'} />
        </label>
      )}
      {errors.map((error) => (
        <p key={error} role="alert">
          {error}
        </p>
      ))}
      <div className="actions">
        <button type="submit" disabled={disabled} aria-describedby="blocked">
          Save another value
        </button>
      </div>
    </form>
  );
}
