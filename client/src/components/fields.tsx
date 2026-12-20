import type { Coords } from '../domain/types';

interface SelectProps {
  label: string;
  name: string;
  options: readonly string[];
  defaultValue: string;
}

export function SelectField({ label, name, options, defaultValue }: SelectProps) {
  return (
    <label>
      {label}
      <select name={name} defaultValue={defaultValue}>
        {options.map((option) => (
          <option key={option}>{option}</option>
        ))}
      </select>
    </label>
  );
}

interface PlaceProps {
  record?: { location_text: string; coords: Coords | null; notes: string };
}

/** The location and notes inputs, which requests and supplies share. */
export function PlaceAndNotesFields({ record }: PlaceProps) {
  return (
    <>
      <label>
        Location
        <input name="location_text" defaultValue={record?.location_text} />
      </label>
      <fieldset>
        <legend>Coordinates (optional)</legend>
        <label>
          Latitude
          <input name="lat" defaultValue={record?.coords?.lat} />
        </label>
        <label>
          Longitude
          <input name="lng" defaultValue={record?.coords?.lng} />
        </label>
      </fieldset>
      <label>
        Notes
        <textarea name="notes" rows={3} defaultValue={record?.notes} />
      </label>
    </>
  );
}
