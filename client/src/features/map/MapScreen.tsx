import { useLiveQuery } from 'dexie-react-hooks';
import { listRecords } from '../../db/records';
import { recordTitle } from '../../domain/format';
import type { Entity } from '../../domain/types';
import type { RecordView } from '../../domain/view';
import { PinMap, type Pin } from './PinMap';

export function MapScreen() {
  const data = useLiveQuery(async () => {
    const requests = await listRecords('request');
    const supplies = await listRecords('supply');
    const pins = [
      ...pinsFor('request', requests, ({ record }) => `${record.urgency}, ${record.status}`),
      ...pinsFor('supply', supplies, ({ record }) => `${record.quantity_available} ${record.unit}`),
    ];
    const missing = [...requests, ...supplies].filter(({ record }) => !record.coords).length;
    return { pins, missing };
  });
  if (!data) return null;
  return (
    <>
      <h1>Map</h1>
      <p>
        <span className="pin pin-request">R</span> Request{' '}
        <span className="pin pin-supply">S</span> Supply
      </p>
      <PinMap label="Map of requests and supplies" pins={data.pins} />
      {data.missing > 0 && (
        <p>
          {data.missing === 1 ? '1 record is' : `${data.missing} records are`} not shown, because no
          coordinates were entered.
        </p>
      )}
    </>
  );
}

/** One pin per place, so records at the same coordinates do not hide each other. */
function pinsFor<E extends Entity>(
  entity: E,
  views: RecordView<E>[],
  detail: (view: RecordView<E>) => string,
): Pin[] {
  const byPlace = new Map<string, Pin>();
  for (const view of views) {
    const { coords } = view.record;
    if (!coords) continue;
    const place = `${coords.lat},${coords.lng}`;
    const pin = byPlace.get(place) ?? { entity, coords, labels: [] };
    pin.labels.push(`${recordTitle(entity, view.record)}: ${detail(view)}`);
    byPlace.set(place, pin);
  }
  return [...byPlace.values()];
}
