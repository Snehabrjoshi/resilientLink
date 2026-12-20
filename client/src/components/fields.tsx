import { useCallback, useMemo, useState } from 'react';
import { readCoords } from '../domain/parse';
import type { Coords } from '../domain/types';
import { PinMap } from '../features/map/PinMap';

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

/** Typed coordinates always work. The map is a second way to fill in the same two inputs. */
export function CoordsFields({ legend, coords }: CoordsProps) {
  const [lat, setLat] = useState(String(coords?.lat ?? ''));
  const [lng, setLng] = useState(String(coords?.lng ?? ''));
  const [showMap, setShowMap] = useState(false);
  const picked = useMemo(() => readCoords(lat, lng), [lat, lng]);
  const pick = useCallback((place: Coords) => {
    setLat(String(place.lat));
    setLng(String(place.lng));
  }, []);

  return (
    <fieldset>
      <legend>{legend}</legend>
      <label>
        Latitude
        <input name="lat" value={lat} onChange={(event) => setLat(event.target.value)} />
      </label>
      <label>
        Longitude
        <input name="lng" value={lng} onChange={(event) => setLng(event.target.value)} />
      </label>
      <div className="wide">
        <button type="button" aria-expanded={showMap} onClick={() => setShowMap(!showMap)}>
          {showMap ? 'Hide map' : 'Choose on a map'}
        </button>
        {showMap && <PinMap label="Tap to set the coordinates" picked={picked} onPick={pick} />}
      </div>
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
