import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useState } from 'react';
import { getSyncState } from '../db/sync';
import type { Audit, Entity } from '../domain/types';
import { getAudit } from '../sync/server';
import { useSyncStatus } from './useSyncStatus';

/**
 * A record's history from the server. Loads again when a sync brings something new, or when
 * the connection returns. `failed` can be true while an older answer is still shown.
 */
export function useAudit(entity: Entity, id: string): { audit: Audit | null; failed: boolean } {
  const { online } = useSyncStatus();
  const cursor = useLiveQuery(async () => (await getSyncState())?.cursor);
  const [answer, setAnswer] = useState<{ id: string; audit: Audit } | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let wanted = true; // A slow, older answer must not replace a newer one.
    getAudit(entity, id).then(
      (audit) => {
        if (!wanted) return;
        setAnswer({ id, audit });
        setFailed(false);
      },
      () => wanted && setFailed(true),
    );
    return () => {
      wanted = false;
    };
  }, [entity, id, online, cursor]);

  return { audit: answer?.id === id ? answer.audit : null, failed };
}
