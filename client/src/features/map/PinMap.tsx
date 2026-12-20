import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { useEffect, useRef, useState } from 'react';
import type { Coords, Entity } from '../../domain/types';

/** The letter and the shape differ, not only the color. */
const ICONS: Record<Entity, L.DivIcon> = {
  // Each sits on its own side of the point, so a request and a supply in one place both show.
  request: icon('R', [28, 28]),
  supply: icon('S', [0, 28]),
};
const PICKED = icon('✕', [14, 14]);

function icon(letter: string, anchor: [number, number]): L.DivIcon {
  const kind = { R: 'request', S: 'supply' }[letter] ?? 'picked';
  return L.divIcon({
    html: letter,
    className: `pin pin-${kind}`,
    iconSize: [28, 28],
    iconAnchor: anchor,
  });
}

export interface Pin {
  entity: Entity;
  coords: Coords;
  /** One per record at this place. */
  labels: string[];
}

interface Props {
  label: string;
  pins?: Pin[];
  picked?: Coords | null;
  /** Called with the place that was tapped. Without it, tapping only moves the map. */
  onPick?: (coords: Coords) => void;
}

export function PinMap({ label, pins, picked, onPick }: Props) {
  const container = useRef<HTMLDivElement>(null);
  const [map, setMap] = useState<L.Map | null>(null);
  const [tilesMissing, setTilesMissing] = useState(false);
  const hasMoved = useRef(false);

  useEffect(() => {
    const created = L.map(container.current!).setView([20, 0], 2);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution:
        '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    })
      .on('tileerror', () => setTilesMissing(true))
      .on('tileload', () => setTilesMissing(false))
      .addTo(created);
    setMap(created);
    return () => {
      created.remove();
      setMap(null);
    };
  }, []);

  useEffect(() => {
    if (!map || !onPick) return;
    const pick = ({ latlng }: L.LeafletMouseEvent) => {
      hasMoved.current = true; // Stay where the person is looking.
      const { lat, lng } = latlng.wrap(); // The map repeats sideways, past 180 degrees.
      onPick({ lat: Number(lat.toFixed(5)), lng: Number(lng.toFixed(5)) });
    };
    map.on('click', pick);
    return () => {
      map.off('click', pick);
    };
  }, [map, onPick]);

  useEffect(() => {
    if (!map) return;
    const layer = L.layerGroup().addTo(map);
    for (const { entity, coords, labels } of pins ?? []) {
      // Text nodes, never HTML: the labels hold whatever other people typed.
      const popup = document.createElement('ul');
      for (const text of labels) popup.appendChild(document.createElement('li')).textContent = text;
      L.marker(coords, { icon: ICONS[entity], title: labels.join('; '), alt: labels.join('; ') })
        .bindPopup(popup)
        .addTo(layer);
    }
    if (picked) L.marker(picked, { icon: PICKED, interactive: false, keyboard: false }).addTo(layer);

    // Only the first time, so a sync does not move the map while someone is using it.
    const places = [...(pins ?? []).map((pin) => pin.coords), ...(picked ? [picked] : [])];
    if (places.length > 0 && !hasMoved.current) {
      hasMoved.current = true;
      map.fitBounds(L.latLngBounds(places), { maxZoom: 14, padding: [40, 40], animate: false });
    }
    return () => {
      layer.remove();
    };
  }, [map, pins, picked]);

  return (
    <>
      <div ref={container} className="map" role="region" aria-label={label} />
      {tilesMissing && (
        <p className="hint">
          The map pictures cannot be loaded. Pins and typed coordinates still work.
        </p>
      )}
    </>
  );
}
