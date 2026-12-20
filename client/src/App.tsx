import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useState } from 'react';
import { NameForm } from './components/NameForm';
import { QueueBar } from './components/QueueBar';
import { getIdentity } from './db/identity';
import { RequestList } from './features/requests/RequestList';
import { SupplyList } from './features/supplies/SupplyList';
import { startSyncing } from './sync/loop';

const PAGES = { requests: 'Requests', supplies: 'Supplies' } as const;
type Page = keyof typeof PAGES;

export function App() {
  const identity = useLiveQuery(getIdentity);
  const [page, setPage] = useState<Page>('requests');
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
          {(Object.keys(PAGES) as Page[]).map((key) => (
            <button
              key={key}
              type="button"
              aria-current={page === key ? 'page' : undefined}
              onClick={() => setPage(key)}
            >
              {PAGES[key]}
            </button>
          ))}
        </nav>
      </header>
      <QueueBar />
      <main>{page === 'requests' ? <RequestList /> : <SupplyList />}</main>
    </>
  );
}
