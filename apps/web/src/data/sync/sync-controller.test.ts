import {
  MemoryLocalStore,
  type OutboxOperation,
  type SyncCycleResult,
  type SyncEngine,
} from '@despensa/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createInMemoryLocks,
  type AppLifecycle,
  type NetworkSnapshot,
  type NetworkStatus,
} from '@/platform';
import { SyncController } from './sync-controller';

const COMPLETED: SyncCycleResult = {
  outcome: 'completed',
  pushed: 0,
  conflicts: 0,
  failed: 0,
  pulled: 0,
};
const NETWORK_FAILURE: SyncCycleResult = { ...COMPLETED, outcome: 'retry', reason: 'network' };

function fakeNetwork(initial: NetworkSnapshot = { connected: true, serverReachable: true }) {
  let snapshot = initial;
  const listeners = new Set<(value: NetworkSnapshot) => void>();
  const set = (next: Partial<NetworkSnapshot>) => {
    snapshot = { ...snapshot, ...next };
    for (const listener of listeners) listener(snapshot);
  };
  const status: NetworkStatus = {
    getSnapshot: () => snapshot,
    isOnline: () => snapshot.connected && snapshot.serverReachable,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    reportReachability: (reachable) => set({ serverReachable: reachable }),
  };
  return { status, set };
}

function fakeLifecycle(foreground = true) {
  let current = foreground;
  const listeners = new Set<(value: boolean) => void>();
  const lifecycle: AppLifecycle = {
    isForeground: () => current,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  return {
    lifecycle,
    set(next: boolean) {
      current = next;
      for (const listener of listeners) listener(next);
    },
  };
}

function operation(overrides: Partial<OutboxOperation>): OutboxOperation {
  return {
    opId: 'op-1',
    entity: 'store',
    uid: 'store-1',
    type: 'upsert',
    baseVersion: 0,
    payload: { name: 'Mercado' },
    createdAt: '2026-12-07T10:00:00.000Z',
    attempts: 0,
    status: 'pending',
    ...overrides,
  };
}

describe('SyncController', () => {
  let store: MemoryLocalStore;
  let runCycle: ReturnType<typeof vi.fn<SyncEngine['runCycle']>>;
  let requestFullResync: ReturnType<typeof vi.fn<SyncEngine['requestFullResync']>>;
  let afterCycle: ReturnType<typeof vi.fn<() => void>>;
  let network: ReturnType<typeof fakeNetwork>;
  let lifecycle: ReturnType<typeof fakeLifecycle>;
  let controller: SyncController;

  const create = (overrides: { intervalMs?: number } = {}) =>
    new SyncController({
      store,
      engine: { runCycle, requestFullResync } as unknown as SyncEngine,
      afterCycle,
      network: network.status,
      lifecycle: lifecycle.lifecycle,
      runExclusive: createInMemoryLocks(),
      lockName: 'test-sync',
      ...overrides,
    });

  beforeEach(() => {
    vi.useFakeTimers();
    store = new MemoryLocalStore();
    runCycle = vi.fn<SyncEngine['runCycle']>().mockResolvedValue(COMPLETED);
    requestFullResync = vi.fn<SyncEngine['requestFullResync']>().mockResolvedValue(undefined);
    afterCycle = vi.fn<() => void>();
    network = fakeNetwork();
    lifecycle = fakeLifecycle();
    controller = create();
  });

  afterEach(() => {
    controller.stop();
    vi.useRealTimers();
  });

  it('syncs on start', async () => {
    controller.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(runCycle).toHaveBeenCalledTimes(1);
  });

  it('debounces local changes into one cycle', async () => {
    controller.start();
    await vi.advanceTimersByTimeAsync(0);
    runCycle.mockClear();

    controller.notifyLocalChange();
    await vi.advanceTimersByTimeAsync(600);
    controller.notifyLocalChange();
    controller.notifyLocalChange();
    await vi.advanceTimersByTimeAsync(999);
    expect(runCycle).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    expect(runCycle).toHaveBeenCalledTimes(1);
  });

  it('retries after a failure with growing waits: 2 s, 4 s, 8 s', async () => {
    runCycle.mockResolvedValue(NETWORK_FAILURE);
    controller.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(runCycle).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(1999);
    expect(runCycle).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(runCycle).toHaveBeenCalledTimes(2);

    await vi.advanceTimersByTimeAsync(3999);
    expect(runCycle).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(runCycle).toHaveBeenCalledTimes(3);

    await vi.advanceTimersByTimeAsync(8000);
    expect(runCycle).toHaveBeenCalledTimes(4);
  });

  it('resets the backoff after a successful cycle', async () => {
    runCycle
      .mockResolvedValueOnce(NETWORK_FAILURE)
      .mockResolvedValueOnce(NETWORK_FAILURE)
      .mockResolvedValue(COMPLETED);
    controller.start();
    await vi.advanceTimersByTimeAsync(0); // fails
    await vi.advanceTimersByTimeAsync(2000); // fails again
    await vi.advanceTimersByTimeAsync(4000); // succeeds
    expect(runCycle).toHaveBeenCalledTimes(3);

    runCycle.mockResolvedValueOnce(NETWORK_FAILURE);
    await controller.requestSync();
    await vi.advanceTimersByTimeAsync(2000); // back to the first step, not 8 s
    expect(runCycle).toHaveBeenCalledTimes(5);
  });

  it('uses the wait the server asks for when it is rate limited', async () => {
    runCycle.mockResolvedValueOnce({
      ...COMPLETED,
      outcome: 'retry',
      reason: 'rate-limited',
      retryAfterMs: 30_000,
    });
    controller.start();
    await vi.advanceTimersByTimeAsync(29_999);
    expect(runCycle).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(runCycle).toHaveBeenCalledTimes(2);
  });

  it('does not touch the network while the device is offline, and syncs at once when it returns', async () => {
    network.set({ connected: false });
    controller.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(runCycle).not.toHaveBeenCalled();
    expect(controller.getStatus().indicator).toEqual({ kind: 'offline', pending: 0 });

    // The backoff was already waiting; coming back online must not wait for it.
    network.set({ connected: true });
    await vi.advanceTimersByTimeAsync(0);
    expect(runCycle).toHaveBeenCalledTimes(1);
    expect(controller.getStatus().online).toBe(true);
  });

  it('does not schedule retries when the session is no longer valid', async () => {
    runCycle.mockResolvedValue({ ...COMPLETED, outcome: 'retry', reason: 'auth' });
    controller.start();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(runCycle).toHaveBeenCalledTimes(1);
  });

  it('syncs every five minutes only while in the foreground', async () => {
    controller.start();
    await vi.advanceTimersByTimeAsync(0);
    runCycle.mockClear();

    await vi.advanceTimersByTimeAsync(5 * 60 * 1000);
    expect(runCycle).toHaveBeenCalledTimes(1);

    lifecycle.set(false);
    await vi.advanceTimersByTimeAsync(10 * 60 * 1000);
    expect(runCycle).toHaveBeenCalledTimes(1);

    lifecycle.set(true); // back after more than five minutes: sync now
    await vi.advanceTimersByTimeAsync(0);
    expect(runCycle).toHaveBeenCalledTimes(2);
  });

  it('runs one cycle at a time and one more pass for requests made meanwhile', async () => {
    let finish: (result: SyncCycleResult) => void = () => undefined;
    runCycle.mockImplementationOnce(
      () => new Promise<SyncCycleResult>((resolve) => (finish = resolve)),
    );

    const first = controller.requestSync();
    await vi.advanceTimersByTimeAsync(0);
    const second = controller.requestSync();
    const third = controller.requestSync();
    expect(runCycle).toHaveBeenCalledTimes(1);

    finish(COMPLETED);
    await Promise.all([first, second, third]);
    expect(runCycle).toHaveBeenCalledTimes(2);
  });

  it('shares the lock with other controllers of the same account', async () => {
    const locks = createInMemoryLocks();
    const order: string[] = [];
    const make = (name: string) =>
      new SyncController({
        store,
        engine: {
          runCycle: async () => {
            order.push(`${name}:start`);
            await new Promise((resolve) => setTimeout(resolve, 50));
            order.push(`${name}:end`);
            return COMPLETED;
          },
        } as unknown as SyncEngine,
        network: network.status,
        lifecycle: lifecycle.lifecycle,
        runExclusive: locks,
        lockName: 'despensa-sync-1',
      });

    const both = Promise.all([make('tab-a').requestSync(), make('tab-b').requestSync()]);
    await vi.advanceTimersByTimeAsync(200);
    await both;

    expect(order).toEqual(['tab-a:start', 'tab-a:end', 'tab-b:start', 'tab-b:end']);
  });

  it('publishes pending, failed and conflict counts from the local queue', async () => {
    const seen: string[] = [];
    controller.subscribe(() => seen.push(controller.getStatus().indicator.kind));
    controller.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(controller.getStatus().indicator.kind).toBe('synced');

    await store.put('outbox', operation({ opId: 'a' }));
    await store.put('outbox', operation({ opId: 'b', uid: 'store-2' }));
    await vi.advanceTimersByTimeAsync(0);
    expect(controller.getStatus()).toMatchObject({
      pending: 2,
      indicator: { kind: 'pending', count: 2 },
    });

    await store.put('outbox', operation({ opId: 'b', uid: 'store-2', status: 'failed' }));
    await vi.advanceTimersByTimeAsync(0);
    expect(controller.getStatus()).toMatchObject({
      pending: 1,
      failed: 1,
      indicator: { kind: 'error', failed: 1 },
    });

    await store.put('conflicts', {
      opId: 'c',
      entity: 'store',
      uid: 'store-3',
      local: {},
      remote: {},
      detectedAt: 't',
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(controller.getStatus()).toMatchObject({
      conflicts: 1,
      indicator: { kind: 'conflict', count: 1 },
    });
    expect(seen).toContain('pending');
  });

  it('shows "syncing" while a cycle runs and the server as unreachable after a network failure', async () => {
    let finish: (result: SyncCycleResult) => void = () => undefined;
    runCycle.mockImplementationOnce(
      () => new Promise<SyncCycleResult>((resolve) => (finish = resolve)),
    );
    controller.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(controller.getStatus().indicator).toEqual({ kind: 'syncing' });

    network.status.reportReachability(false); // what the API client reports when fetch fails
    finish(NETWORK_FAILURE);
    await vi.advanceTimersByTimeAsync(0);
    expect(controller.getStatus().indicator).toEqual({ kind: 'offline', pending: 0 });
  });

  it('puts failed operations back in the queue when asked to retry', async () => {
    await store.put(
      'outbox',
      operation({ opId: 'a', status: 'failed', attempts: 2, lastError: 'Nombre duplicado' }),
    );

    await controller.retryFailed();

    expect(await store.get<OutboxOperation>('outbox', 'a')).toMatchObject({
      status: 'pending',
      attempts: 0,
    });
    expect(runCycle).toHaveBeenCalledTimes(1);
  });

  it('puts back only the change asked for, leaving the other failed ones alone', async () => {
    await store.put(
      'outbox',
      operation({
        opId: 'a',
        status: 'failed',
        attempts: 2,
        lastError: 'Nombre duplicado',
        lastErrorCode: 'DUPLICATE',
      }),
    );
    await store.put(
      'outbox',
      operation({ opId: 'b', uid: 'store-2', status: 'failed', attempts: 1, lastError: 'No' }),
    );
    await store.put('outbox', operation({ opId: 'c', uid: 'store-3', status: 'conflict' }));

    await controller.retry('a');
    await controller.retry('c'); // a conflict is not retried: it has its own resolution

    const a = await store.get<OutboxOperation>('outbox', 'a');
    expect(a).toMatchObject({ status: 'pending', attempts: 0 });
    expect(a?.lastError).toBeUndefined();
    expect(a?.lastErrorCode).toBeUndefined();
    expect(await store.get<OutboxOperation>('outbox', 'b')).toMatchObject({ status: 'failed' });
    expect(await store.get<OutboxOperation>('outbox', 'c')).toMatchObject({ status: 'conflict' });
  });

  it('never waits more than five minutes between retries', async () => {
    runCycle.mockResolvedValue(NETWORK_FAILURE);
    // Without the periodic sync, which would also count as an attempt.
    controller = create({ intervalMs: 24 * 60 * 60 * 1000 });
    controller.start();
    await vi.advanceTimersByTimeAsync(0);
    // 2 + 4 + 8 + 16 + 32 + 64 + 128 + 256 s: the eighth retry has been made.
    await vi.advanceTimersByTimeAsync(510_000);
    expect(runCycle).toHaveBeenCalledTimes(9);

    // From here on the wait is 300 s, not 512 s.
    await vi.advanceTimersByTimeAsync(299_999);
    expect(runCycle).toHaveBeenCalledTimes(9);
    await vi.advanceTimersByTimeAsync(1);
    expect(runCycle).toHaveBeenCalledTimes(10);
    await vi.advanceTimersByTimeAsync(300_000);
    expect(runCycle).toHaveBeenCalledTimes(11);
  });

  it('a failed cycle loses nothing: the queue is the same when the retry runs', async () => {
    await store.put('outbox', operation({ opId: 'a' }));
    await store.put('outbox', operation({ opId: 'b', uid: 'store-2' }));
    runCycle.mockResolvedValueOnce({ ...COMPLETED, outcome: 'retry', reason: 'server' });
    controller.start();
    await vi.advanceTimersByTimeAsync(0);

    expect(await store.count('outbox')).toBe(2);
    expect(controller.getStatus()).toMatchObject({ pending: 2, failed: 0 });
    await vi.advanceTimersByTimeAsync(2000);
    expect(runCycle).toHaveBeenCalledTimes(2);
  });

  it('syncs when the app comes back to the foreground, but not twice within 30 s', async () => {
    controller.start();
    await vi.advanceTimersByTimeAsync(0);
    runCycle.mockClear();

    lifecycle.set(false);
    await vi.advanceTimersByTimeAsync(10_000);
    lifecycle.set(true); // a quick look at another tab
    await vi.advanceTimersByTimeAsync(0);
    expect(runCycle).not.toHaveBeenCalled();

    lifecycle.set(false);
    await vi.advanceTimersByTimeAsync(25_000);
    lifecycle.set(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(runCycle).toHaveBeenCalledTimes(1);
  });

  it('coming back to the foreground does not wait for a retry that was scheduled', async () => {
    runCycle.mockResolvedValue(NETWORK_FAILURE);
    controller.start();
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(2000 + 4000 + 8000 + 16_000 + 32_000);
    expect(runCycle).toHaveBeenCalledTimes(6); // next retry in 64 s

    lifecycle.set(false);
    await vi.advanceTimersByTimeAsync(40_000);
    runCycle.mockResolvedValue(COMPLETED);
    lifecycle.set(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(runCycle).toHaveBeenCalledTimes(7);
  });

  it('runs the after-cycle hook only when a cycle completes', async () => {
    runCycle.mockResolvedValueOnce(NETWORK_FAILURE);
    await controller.requestSync();
    expect(afterCycle).not.toHaveBeenCalled();

    await controller.requestSync();
    expect(afterCycle).toHaveBeenCalledTimes(1);
  });

  describe('discarding a change the server refused', () => {
    it('a record that never reached the server disappears with everything queued for it', async () => {
      await store.put('recipes', {
        uid: 'recipe-1',
        name: 'Guacamole',
        version: 0,
        updatedAt: 't',
        deletedAt: null,
        syncState: 'pending',
      });
      await store.put(
        'outbox',
        operation({ opId: 'a', entity: 'recipe', uid: 'recipe-1', status: 'failed' }),
      );
      await store.put(
        'outbox',
        operation({
          opId: 'b',
          entity: 'recipe',
          uid: 'recipe-1',
          type: 'image',
          payload: { action: 'put', imageUid: 'image-1' },
        }),
      );
      await store.put('images', { uid: 'image-1', recipeUid: 'recipe-1', status: 'pending' });

      await controller.discard('a');

      expect(await store.count('recipes', { includeDeleted: true })).toBe(0);
      expect(await store.count('outbox')).toBe(0);
      expect(await store.count('images')).toBe(0);
      expect(requestFullResync).not.toHaveBeenCalled();
    });

    it('a plan that never reached the server takes its shopping list and its marks with it', async () => {
      const base = { version: 0, updatedAt: 't', deletedAt: null, syncState: 'pending' };
      await store.put('plans', { uid: 'plan-1', name: 'Lunes', ...base });
      await store.put('shoppingLists', { uid: 'list-1', planUid: 'plan-1', ...base });
      await store.put('shoppingListItems', {
        uid: 'item-1',
        listUid: 'list-1',
        sortOrder: 0,
        ...base,
      });
      await store.put(
        'outbox',
        operation({ opId: 'a', entity: 'pantry-plan', uid: 'plan-1', status: 'failed' }),
      );
      await store.put('outbox', operation({ opId: 'b', entity: 'shopping-list', uid: 'list-1' }));
      await store.put(
        'outbox',
        operation({ opId: 'c', entity: 'shopping-list-item', uid: 'item-1' }),
      );

      await controller.discard('a');

      expect(await store.count('plans', { includeDeleted: true })).toBe(0);
      expect(await store.count('shoppingLists', { includeDeleted: true })).toBe(0);
      expect(await store.count('shoppingListItems', { includeDeleted: true })).toBe(0);
      expect(await store.count('outbox')).toBe(0);
    });

    it('a record the server has goes back to the server version', async () => {
      await store.put('stores', {
        uid: 'store-1',
        name: 'Nombre rechazado',
        version: 3,
        updatedAt: 't',
        deletedAt: null,
        syncState: 'pending',
      });
      await store.put('outbox', operation({ opId: 'a', status: 'failed', baseVersion: 3 }));

      await controller.discard('a');

      expect(await store.count('outbox')).toBe(0);
      expect(await store.get('stores', 'store-1')).toMatchObject({ syncState: 'synced' });
      // The content is downloaded again: the local copy still has the refused edit.
      expect(requestFullResync).toHaveBeenCalledTimes(1);
      expect(runCycle).toHaveBeenCalledTimes(1);
    });

    it('a refused picture is dropped and the recipe stays', async () => {
      await store.put('recipes', {
        uid: 'recipe-1',
        name: 'Guacamole',
        version: 1,
        updatedAt: 't',
        deletedAt: null,
        syncState: 'pending',
      });
      await store.put('images', { uid: 'image-1', recipeUid: 'recipe-1', status: 'pending' });
      await store.put(
        'outbox',
        operation({
          opId: 'b',
          entity: 'recipe',
          uid: 'recipe-1',
          type: 'image',
          status: 'failed',
          payload: { action: 'put', imageUid: 'image-1' },
        }),
      );

      await controller.discard('b');

      expect(await store.count('images')).toBe(0);
      expect(await store.get('recipes', 'recipe-1')).toMatchObject({ syncState: 'synced' });
    });

    it('leaves alone a change that is still waiting to be sent', async () => {
      await store.put('outbox', operation({ opId: 'a', status: 'pending' }));

      await controller.discard('a');

      expect(await store.count('outbox')).toBe(1);
    });
  });
});
