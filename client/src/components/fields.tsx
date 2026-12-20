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

interface CoordsProps {
  legend: string;
  coords: Coords | null;
}

export function CoordsFields({ legend, coords }: CoordsProps) {
  return (
    <fieldset>
      <legend>{legend}</legend>
      <label>
        Latitude
        <input name="lat" defaultValue={coords?.lat} />
      </label>
      <label>
        Longitude
        <input name="lng" defaultValue={coords?.lng} />
      </label>
    </fieldset>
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
      <CoordsFields legend="Coordinates (optional)" coords={record?.coords ?? null} />
      <label>
        Notes
        <textarea name="notes" rows={3} defaultValue={record?.notes} />
      </label>
    </>
  );
}
