import type { Coords, RequestFields, SupplyFields } from './types';
import { KINDS, STATUSES, URGENCIES } from './types';

/** Either valid fields or a list of messages to show. */
export type Parsed<T> = { ok: true; fields: T } | { ok: false; errors: string[] };

// Postgres integer columns hold at most this much.
const MAX_INTEGER = 2_147_483_647;

export function parseRequest(form: FormData): Parsed<RequestFields> {
  const errors: string[] = [];
  const fields: RequestFields = {
    kind: choice(form, 'kind', KINDS),
    people_count: wholeNumber(form, 'people_count', 'Number of people', 1, errors),
    urgency: choice(form, 'urgency', URGENCIES),
    status: choice(form, 'status', STATUSES),
    assigned_to: text(form, 'assigned_to') || null,
    location_text: text(form, 'location_text'),
    coords: coords(form, errors),
    notes: text(form, 'notes'),
  };
  return errors.length ? { ok: false, errors } : { ok: true, fields };
}

export function parseSupply(form: FormData): Parsed<SupplyFields> {
  const errors: string[] = [];
  const fields: SupplyFields = {
    name: text(form, 'name'),
    unit: text(form, 'unit'),
    quantity_available: wholeNumber(form, 'quantity_available', 'Quantity left', 0, errors),
    location_text: text(form, 'location_text'),
    coords: coords(form, errors),
    notes: text(form, 'notes'),
  };
  if (!fields.name) errors.unshift('Enter a name.');
  if (!fields.unit) errors.push('Enter a unit, such as boxes or litres.');
  return errors.length ? { ok: false, errors } : { ok: true, fields };
}

/** One field on its own, for a conflict resolved with another value. Null if it has no input. */
export function parseField(field: string, form: FormData): Parsed<unknown> | null {
  const errors: string[] = [];
  const value = fieldValue(field, form, errors);
  if (value === undefined) return null;
  return errors.length ? { ok: false, errors } : { ok: true, fields: value };
}

/** Only the fields that can be in conflict: the others are last to sync wins. */
function fieldValue(field: string, form: FormData, errors: string[]): unknown {
  switch (field) {
    case 'quantity_available':
      return wholeNumber(form, field, 'Quantity left', 0, errors);
    case 'people_count':
      return wholeNumber(form, field, 'Number of people', 1, errors);
    case 'kind':
      return choice(form, field, KINDS);
    case 'urgency':
      return choice(form, field, URGENCIES);
    case 'status':
      return choice(form, field, STATUSES);
    case 'assigned_to':
      return text(form, field) || null;
    case 'coords':
      return coords(form, errors);
    default:
      return undefined;
  }
}

function text(form: FormData, name: string): string {
  return String(form.get(name) ?? '').trim();
}

/** Falls back to the first option, which a select element never needs. */
function choice<T extends string>(form: FormData, name: string, options: readonly [T, ...T[]]): T {
  const value = text(form, name);
  return options.find((option) => option === value) ?? options[0];
}

function wholeNumber(
  form: FormData,
  name: string,
  label: string,
  min: number,
  errors: string[],
): number {
  const raw = text(form, name);
  const value = Number(raw);
  if (!/^\d+$/.test(raw) || value < min || value > MAX_INTEGER) {
    errors.push(`${label} must be a whole number, ${min} or more.`);
  }
  return value;
}

function coords(form: FormData, errors: string[]): Coords | null {
  const rawLat = text(form, 'lat');
  const rawLng = text(form, 'lng');
  if (!rawLat && !rawLng) return null;

  const place = readCoords(rawLat, rawLng);
  if (!rawLat || !rawLng) {
    errors.push('Enter both latitude and longitude, or leave both empty.');
  } else if (!place) {
    errors.push('Latitude must be from -90 to 90, and longitude from -180 to 180.');
  }
  return place;
}

/** Null unless both are numbers in range. */
export function readCoords(rawLat: string, rawLng: string): Coords | null {
  if (!rawLat.trim() || !rawLng.trim()) return null;
  const lat = Number(rawLat);
  const lng = Number(rawLng);
  return Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : null;
}
