import type { Audit, Conflict, Entity } from '../domain/types';

/** Requests that need a connection. Everything else goes through the queue and exchange.ts. */

const TIMEOUT_MS = 30_000;

export async function getAudit(entity: Entity, id: string): Promise<Audit> {
  const response = await fetch(`/audit/${entity}/${id}`, {
    cache: 'no-store',
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`The sync server answered ${response.status}`);
  return (await response.json()) as Audit;
}

export interface Resolution {
  /** Reused when the same choice is sent again, so a lost answer cannot apply it twice. */
  op_id: string;
  device_id: string;
  actor: string;
  choice: NonNullable<Conflict['resolution']>;
  value?: unknown;
  /** These two say what was on screen. The server refuses if either has moved on. */
  expected_version: number;
  expected_incoming_op_id: string;
}

/** Returns null once saved, or the reason for a refusal. Throws if there was no answer. */
export async function sendResolution(
  conflictId: string,
  resolution: Resolution,
): Promise<string | null> {
  const response = await fetch(`/conflicts/${conflictId}/resolve`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(resolution),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (response.ok) return null;
  if (![404, 409, 422].includes(response.status)) {
    throw new Error(`The sync server answered ${response.status}`);
  }
  const { detail } = (await response.json()) as { detail: unknown };
  return typeof detail === 'string' ? detail : 'The server refused this value.';
}
