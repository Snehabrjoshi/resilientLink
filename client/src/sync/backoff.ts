const MIN_MS = 1_000;
const MAX_MS = 60_000;

/**
 * How long to wait after a number of failures in a row: a random time from 1 second up to
 * a limit that doubles each time, to 60 seconds at most. The randomness keeps clients that
 * lost the server together from all coming back at the same moment.
 */
export function backoffMs(failures: number, random: () => number = Math.random): number {
  const limit = Math.min(MAX_MS, MIN_MS * 2 ** failures);
  return MIN_MS + random() * (limit - MIN_MS);
}
