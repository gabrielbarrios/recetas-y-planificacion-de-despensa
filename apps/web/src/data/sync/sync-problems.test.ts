import { MemoryLocalStore, type OutboxOperation } from '@despensa/shared';
import { describe, expect, it, vi } from 'vitest';
import { observeSyncProblems, type SyncProblem } from './sync-problems';

function operation(overrides: Partial<OutboxOperation>): OutboxOperation {
  return {
    opId: 'op-1',
    entity: 'recipe',
    uid: 'recipe-1',
    type: 'upsert',
    baseVersion: 0,
    payload: {},
    createdAt: '2026-12-08T10:00:00.000Z',
    attempts: 1,
    status: 'pending',
    ...overrides,
  };
}

describe('observeSyncProblems', () => {
  it('lists refused and collided changes with the name of their record, oldest first', async () => {
    const store = new MemoryLocalStore();
    await store.put('recipes', { uid: 'recipe-1', name: 'Guacamole', deletedAt: null });
    await store.put('stores', {
      uid: 'store-1',
      name: 'Mercado',
      deletedAt: '2026-12-08T09:00:00Z',
    });
    await store.put('outbox', operation({ opId: 'waiting' }));
    await store.put(
      'outbox',
      operation({
        opId: 'refused',
        status: 'failed',
        lastError: 'La receta usa algo que ya no existe.',
        lastErrorCode: 'REFERENCE_NOT_FOUND',
        createdAt: '2026-12-08T10:00:02.000Z',
      }),
    );
    await store.put(
      'outbox',
      operation({
        opId: 'collided',
        entity: 'store',
        uid: 'store-1',
        type: 'delete',
        status: 'conflict',
        createdAt: '2026-12-08T10:00:01.000Z',
      }),
    );
    const seen: SyncProblem[][] = [];

    const stop = observeSyncProblems(store, (problems) => seen.push(problems));
    await vi.waitFor(() => expect(seen.length).toBeGreaterThan(0));
    stop();

    expect(seen.at(-1)).toEqual([
      {
        opId: 'collided',
        entity: 'store',
        uid: 'store-1',
        action: 'delete',
        status: 'conflict',
        message: null,
        code: null,
        recordName: 'Mercado',
      },
      {
        opId: 'refused',
        entity: 'recipe',
        uid: 'recipe-1',
        action: 'save',
        status: 'failed',
        message: 'La receta usa algo que ya no existe.',
        code: 'REFERENCE_NOT_FOUND',
        recordName: 'Guacamole',
      },
    ]);
  });
});
