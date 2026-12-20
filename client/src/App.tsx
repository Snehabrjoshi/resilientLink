import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect } from 'react';
import { NameForm } from './components/NameForm';
import { QueueBar } from './components/QueueBar';
import { getIdentity } from './db/identity';
import { HistoryScreen } from './features/audit/HistoryScreen';
import { ConflictList } from './features/conflicts/ConflictList';
import { ConflictScreen } from './features/conflicts/ConflictScreen';
import { MapScreen } from './features/map/MapScreen';
import { RejectedList } from './features/rejected/RejectedList';
import { RequestList } from './features/requests/RequestList';
import { SupplyList } from './features/supplies/SupplyList';
import { useRoute, type Route } from './router';
import { startSyncing } from './sync/loop';

const PAGES = {
  requests: 'Requests',
  supplies: 'Supplies',
  map: 'Map',
  conflicts: 'Conflicts',
} as const;

export function App() {
  const identity = useLiveQuery(getIdentity);
  const route = useRoute();
  const hasName = Boolean(identity);
  useEffect(() => (hasName ? startSyncing() : undefined), [hasName]);

  if (identity === undefined) return null; // Still reading from IndexedDB.
  if (identity === null) return <NameForm />;

  return (
    <>
      <header>
        <p className="brand">ResilientLink</p>
        <p>Logging as {identity.actor}</p>
        <nav aria-label="Pages">
          {(Object.keys(PAGES) as (keyof typeof PAGES)[]).map((key) => (
            <button
              key={key}
              type="button"
              aria-current={route.page === key ? 'page' : undefined}
              onClick={() => (window.location.hash = key)}
            >
              {PAGES[key]}
            </button>
          ))}
        </nav>
      </header>
      <QueueBar />
      <main>
        <CurrentPage route={route} />
      </main>
    </>
  );
}

function CurrentPage({ route }: { route: Route }) {
  switch (route.page) {
    case 'requests':
      return <RequestList />;
    case 'supplies':
      return <SupplyList />;
    case 'map':
      return <MapScreen />;
    case 'conflicts':
      return <ConflictList />;
    case 'conflict':
      return <ConflictScreen key={route.id} id={route.id} />;
    case 'history':
      return <HistoryScreen key={route.id} entity={route.entity} id={route.id} />;
    case 'rejected':
      return <RejectedList />;
  }
}
