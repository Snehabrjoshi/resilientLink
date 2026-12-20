import { describe, expect, it } from 'vitest';
import { parseRequest, parseSupply } from '../src/domain/parse';

function form(values: Record<string, string>): FormData {
  const data = new FormData();
  for (const [name, value] of Object.entries(values)) data.set(name, value);
  return data;
}

const request = { kind: 'food', urgency: 'high', status: 'open', people_count: '4' };
const supply = { name: 'Cots', unit: 'cots', quantity_available: '0' };

describe('parseRequest', () => {
  it('returns typed fields, with empty values as null', () => {
    expect(parseRequest(form({ ...request, notes: ' hi ' }))).toEqual({
      ok: true,
      fields: {
        kind: 'food',
        urgency: 'high',
        status: 'open',
        people_count: 4,
        assigned_to: null,
        location_text: '',
        coords: null,
        notes: 'hi',
      },
    });
  });

  it.each(['', '0', '-1', '2.5', '1e3', 'many', '99999999999'])('rejects %j people', (count) => {
    expect(parseRequest(form({ ...request, people_count: count })).ok).toBe(false);
  });

  it.each([
    ['12', ''],
    ['', '12'],
    ['91', '0'],
    ['0', '-181'],
    ['north', '0'],
  ])('rejects coordinates %j, %j', (lat, lng) => {
    expect(parseRequest(form({ ...request, lat, lng })).ok).toBe(false);
  });

  it('accepts coordinates at zero and at the limits', () => {
    expect(parseRequest(form({ ...request, lat: '0', lng: '-180' }))).toMatchObject({
      fields: { coords: { lat: 0, lng: -180 } },
    });
  });
});

describe('parseSupply', () => {
  it('accepts a quantity of zero', () => {
    expect(parseSupply(form(supply))).toMatchObject({ ok: true, fields: { quantity_available: 0 } });
  });

  it('requires a name, a unit and a quantity', () => {
    expect(parseSupply(form({}))).toMatchObject({ ok: false, errors: { length: 3 } });
  });
});
