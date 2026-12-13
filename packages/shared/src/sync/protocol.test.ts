import { describe, expect, it } from 'vitest';
import { createMonotonicClock } from './clock';
import { deriveSyncIndicator } from './indicator';
import { nextRetryDelayMs } from './protocol';

describe('nextRetryDelayMs', () => {
  it('starts at 2 s and doubles on each attempt', () => {
    expect([1, 2, 3, 4, 5].map(nextRetryDelayMs)).toEqual([2000, 4000, 8000, 16000, 32000]);
  });

  it('never exceeds 5 minutes', () => {
    expect(nextRetryDelayMs(8)).toBe(256000);
    expect(nextRetryDelayMs(9)).toBe(300000);
    expect(nextRetryDelayMs(50)).toBe(300000);
  });

  it('treats zero or negative attempts as the first one', () => {
    expect(nextRetryDelayMs(0)).toBe(2000);
    expect(nextRetryDelayMs(-3)).toBe(2000);
  });
});

describe('createMonotonicClock', () => {
  it('never repeats a timestamp even when the system clock stands still or goes back', () => {
    const readings = [1000, 1000, 1000, 990, 2000];
    const clock = createMonotonicClock(() => readings.shift() ?? 2000);
    const stamps = [clock(), clock(), clock(), clock(), clock()];
    expect(new Set(stamps).size).toBe(5);
    expect([...stamps].sort()).toEqual(stamps);
    expect(stamps[4]).toBe(new Date(2000).toISOString());
  });
});

describe('deriveSyncIndicator', () => {
  const base = {
    online: true,
    syncing: false,
    pending: 0,
    failed: 0,
    conflicts: 0,
    lastSyncedAt: 't',
  };

  it('is "synced" with an empty queue', () => {
    expect(deriveSyncIndicator(base)).toEqual({ kind: 'synced', lastSyncedAt: 't' });
  });

  it('shows pending changes while waiting, and "syncing" while a cycle runs', () => {
    expect(deriveSyncIndicator({ ...base, pending: 3 })).toEqual({ kind: 'pending', count: 3 });
    expect(deriveSyncIndicator({ ...base, pending: 3, syncing: true })).toEqual({
      kind: 'syncing',
    });
  });

  it('shows offline with its pending count over syncing and pending', () => {
    expect(deriveSyncIndicator({ ...base, online: false, pending: 2, syncing: true })).toEqual({
      kind: 'offline',
      pending: 2,
    });
  });

  it('puts errors above offline and conflicts above everything', () => {
    expect(deriveSyncIndicator({ ...base, online: false, failed: 1, pending: 2 })).toEqual({
      kind: 'error',
      failed: 1,
    });
    expect(deriveSyncIndicator({ ...base, online: false, failed: 1, conflicts: 2 })).toEqual({
      kind: 'conflict',
      count: 2,
    });
  });
});
