import type { Entity, EntityRecord, RequestFields, SupplyFields } from './types';

type Field = keyof RequestFields | keyof SupplyFields | 'deleted';

const FIELD_LABELS: Record<Field, string> = {
  kind: 'need',
  people_count: 'number of people',
  urgency: 'urgency',
  status: 'status',
  assigned_to: 'assigned to',
  name: 'name',
  unit: 'unit',
  quantity_available: 'quantity left',
  location_text: 'location',
  coords: 'coordinates',
  notes: 'notes',
  deleted: 'deletion',
};

export function fieldLabel(field: string): string {
  return FIELD_LABELS[field as Field] ?? field;
}

export function showValue(value: unknown): string {
  if (value === null || value === undefined || value === '') return 'none';
  if (value === true) return 'deleted';
  if (value === false) return 'not deleted';
  if (typeof value === 'object') {
    if ('lat' in value && 'lng' in value) return `${value.lat}, ${value.lng}`;
    return showFields(value);
  }
  return String(value);
}

/** Several fields on one line, such as the payload of an edit. */
export function showFields(fields: object): string {
  return Object.entries(fields)
    .map(([field, value]) => `${fieldLabel(field)}: ${showValue(value)}`)
    .join('; ');
}

export function showTime(time: string): string {
  return new Date(time).toLocaleString();
}

export function recordTitle<E extends Entity>(entity: E, record: EntityRecord[E]): string {
  if (entity === 'supply') return (record as EntityRecord['supply']).name;
  const { kind, people_count } = record as EntityRecord['request'];
  return `${kind} for ${people_count}`;
}
