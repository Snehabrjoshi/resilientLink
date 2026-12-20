import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { useEffect, useRef, useState } from 'react';
import type { Coords, Entity } from '../../domain/types';

const KIND: Record<Entity, string> = { request: 'Request', supply: 'Supply' };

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
  const markers = useRef(new Map<string, L.Marker>());

  useEffect(() => {
    const shown = markers.current;
    const created = L.map(container.current!).setView([20, 0], 2);
    created.getContainer().addEventListener('keydown', (event) => onKey(created, event));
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
      shown.clear();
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
    if (map) showPins(map, markers.current, pins ?? []);
  }, [map, pins]);

  useEffect(() => {
    if (!map) return;
    const layer = L.layerGroup().addTo(map);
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

/** Leaflet opens pins with Enter, but only closes a popup if the map itself has focus, and
 * its buttons, which are links or plain elements, do not react to Space. */
function onKey(map: L.Map, event: KeyboardEvent) {
  if (event.key === 'Escape') {
    map.closePopup();
  } else if (event.key === ' ' && event.target instanceof HTMLElement) {
    if (event.target.getAttribute('role') !== 'button') return;
    event.preventDefault(); // Or the page scrolls.
    event.target.click();
  }
}

/** Changes only the pins that differ, so a sync does not close a popup someone is reading. */
function showPins(map: L.Map, shown: Map<string, L.Marker>, pins: Pin[]) {
  const wanted = new Map(
    pins.map((pin) => [`${pin.entity} ${pin.coords.lat},${pin.coords.lng}`, pin]),
  );
  for (const [place, marker] of shown) {
    if (wanted.has(place)) continue;
    const hadFocus = marker.getElement() === document.activeElement;
    marker.remove();
    shown.delete(place);
    if (hadFocus) map.getContainer().focus();
  }
  for (const [place, pin] of wanted) {
    const marker = shown.get(place) ?? addPin(map, pin);
    shown.set(place, marker);
    describe(marker, pin);
  }
}

/** Focus moves into the popup when it opens, and back to the pin when it closes. */
function addPin(map: L.Map, { entity, coords }: Pin): L.Marker {
  const popup = L.popup();
  return L.marker(coords, { icon: ICONS[entity] })
    .bindPopup(popup)
    .on('popupopen', ({ target }: L.LeafletEvent) => {
      const element = popup.getElement()!;
      element.setAttribute('role', 'dialog');
      element.setAttribute('aria-label', nameOf(target as L.Marker));
      element.tabIndex = -1;
      element.focus({ preventScroll: true }); // Leaflet moves the map to show the popup.
    })
    .on('popupclose', ({ target }: L.LeafletEvent) => {
      if (!popup.getElement()?.contains(document.activeElement)) return;
      // The pin is gone if its record was deleted or moved meanwhile.
      ((target as L.Marker).getElement() ?? map.getContainer()).focus();
    })
    .addTo(map);
}

function describe(marker: L.Marker, { entity, labels }: Pin) {
  const name = `${KIND[entity]}: ${labels.join('; ')}`;
  if (nameOf(marker) === name) return;
  marker.getElement()!.setAttribute('aria-label', name);
  marker.getElement()!.title = name;
  // Text nodes, never HTML: the labels hold whatever other people typed.
  const list = document.createElement('ul');
  for (const text of labels) list.appendChild(document.createElement('li')).textContent = text;
  marker.setPopupContent(list);
  marker.getPopup()?.getElement()?.setAttribute('aria-label', name);
}

const nameOf = (marker: L.Marker) => marker.getElement()?.getAttribute('aria-label') ?? '';
