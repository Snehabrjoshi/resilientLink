import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { connectionLabel } from '../src/components/useSyncStatus';
import { backoffMs } from '../src/sync/backoff';
import { SyncLoop } from '../src/sync/loop';

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});
const settle = () => vi.advanceTimersByTimeAsync(0);

it('doubles the longest wait, from 1 second to 60', () => {
  const longest = [1, 2, 3, 4, 5, 6, 7, 50].map((failures) => backoffMs(failures, () => 1));
  expect(longest).toEqual([2_000, 4_000, 8_000, 16_000, 32_000, 60_000, 60_000, 60_000]);
  expect(backoffMs(6, () => 0)).toBe(1_000);
});

it('waits after a failure, then retries by itself', async () => {
  vi.spyOn(Math, 'random').mockReturnValue(1); // The longest wait: 2 seconds.
  const exchange = vi.fn().mockRejectedValueOnce(new Error('down')).mockResolvedValue(undefined);
  const loop = new SyncLoop(exchange);
  loop.request();
  await settle();
  expect(loop.getStatus()).toEqual({ lastResult: 'failed', syncing: false });

  loop.request(); // Such as a local edit. It must not skip the wait.
  await vi.advanceTimersByTimeAsync(1_999);
  expect(exchange).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1);
  expect(exchange).toHaveBeenCalledTimes(2);
  expect(loop.getStatus().lastResult).toBe('succeeded');
});

it('lets "Sync now" skip the wait, without a second retry afterwards', async () => {
  const exchange = vi.fn().mockRejectedValueOnce(new Error('down')).mockResolvedValue(undefined);
  const loop = new SyncLoop(exchange);
  loop.request();
  await settle();
  loop.request({ skipWait: true });
  await vi.advanceTimersByTimeAsync(120_000);
  expect(exchange).toHaveBeenCalledTimes(2);
});

it('runs one sync at a time, and once more if asked meanwhile', async () => {
  const finish: (() => void)[] = [];
  const exchange = vi.fn(() => new Promise<void>((resolve) => finish.push(resolve)));
  const loop = new SyncLoop(exchange);
  loop.request();
  loop.request();
  loop.request();
  expect(exchange).toHaveBeenCalledTimes(1);
  finish[0]!();
  await settle();
  expect(exchange).toHaveBeenCalledTimes(2);
  finish[1]!();
  await settle();
  expect(exchange).toHaveBeenCalledTimes(2);
});

it('says Online only after a successful sync', () => {
  expect(connectionLabel('succeeded', true)).toBe('Online');
  expect(connectionLabel('failed', true)).toBe('Cannot sync with the server');
  expect(connectionLabel('unknown', true)).toBe('Connecting');
  expect(connectionLabel('failed', false)).toBe('Offline');
  expect(connectionLabel('unknown', false)).toBe('Offline');
  // A server on this computer can be reached without any network.
  expect(connectionLabel('succeeded', false)).toBe('Online');
});
