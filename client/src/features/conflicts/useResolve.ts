import { useRef, useState } from 'react';
import type { ConflictView } from '../../db/conflicts';
import { getIdentity } from '../../db/identity';
import { syncLoop } from '../../sync/loop';
import { sendResolution, type Resolution } from '../../sync/server';

/** Sends a choice about exactly the values in `shown`. */
export function useResolve({ conflict, record }: ConflictView) {
  const [state, setState] = useState({ sending: false, saved: false, problem: '' });
  const lastAttempt = useRef({ request: '', opId: '' });

  async function resolve(choice: Resolution['choice'], value?: unknown) {
    const seen = {
      choice,
      ...(choice === 'custom' && { value }),
      expected_version: record.version,
      expected_incoming_op_id: conflict.incoming_op_id,
    };
    // The same choice again is a retry and keeps its op_id. A different one needs a new
    // op_id, or the server would answer with the result of the first.
    const request = JSON.stringify(seen);
    if (lastAttempt.current.request !== request) {
      lastAttempt.current = { request, opId: crypto.randomUUID() };
    }

    setState({ sending: true, saved: false, problem: '' });
    let problem: string | null;
    try {
      const identity = await getIdentity();
      if (!identity) throw new Error('Cannot resolve before a name is set');
      problem = await sendResolution(conflict.id, {
        ...seen,
        op_id: lastAttempt.current.opId,
        device_id: identity.deviceId,
        actor: identity.actor,
      });
    } catch {
      problem =
        'The server did not answer, so this may or may not have been saved. It is safe to try again.';
    }
    setState({ sending: false, saved: problem === null, problem: problem ?? '' });
    // The result arrives through the feed, like every other change.
    syncLoop.request({ skipWait: true });
  }

  return { resolve, state };
}
