import { MemoryLocalStore, META_KEYS, type OutboxOperation } from '@despensa/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestWorkspace, draft, type TestWorkspace } from '@/test/harness';
import { purgeLegacySavedRecipes } from './legacy-saved-recipes';

const LINK = 'a0000000-0000-4000-8000-000000000001';
const FOREIGN = 'f0000000-0000-4000-8000-000000000099';

function savedOp(type: 'upsert' | 'delete', opId: string): OutboxOperation {
  return {
    opId,
    entity: 'saved-recipe',
    uid: LINK,
    type,
    baseVersion: 0,
    payload: type === 'upsert' ? { recipeUid: FOREIGN } : null,
    createdAt: '2026-12-01T10:00:00.000Z',
    attempts: 0,
    status: 'conflict',
  };
}

describe('purgeLegacySavedRecipes', () => {
  let ws: TestWorkspace;

  beforeEach(async () => {
    ws = createTestWorkspace({ store: new MemoryLocalStore() });
    await ws.catalog.seed();
  });

  afterEach(async () => {
    await ws.store.destroy();
  });

  /** What a device of the old model kept: link, copy, queued save with its conflict, notice. */
  const seedOldDevice = async () => {
    await ws.store.put('savedRecipes', {
      uid: LINK,
      recipeUid: FOREIGN,
      version: 1,
      updatedAt: '2026-12-01T10:00:00.000Z',
      deletedAt: null,
      syncState: 'synced',
    });
    await ws.store.put('savedRecipeCopies', { uid: FOREIGN, name: 'Mole de olla' });
    await ws.store.put('outbox', savedOp('upsert', 'op-1'));
    await ws.store.put('conflicts', {
      opId: 'op-1',
      entity: 'saved-recipe',
      uid: LINK,
      local: {},
      remote: null,
      detectedAt: '2026-12-01T10:00:00.000Z',
    });
    await ws.store.put('meta', {
      key: META_KEYS.savedUnavailable,
      value: [{ recipeUid: FOREIGN, name: 'Mole de olla' }],
    });
  };

  it('removes everything of the saved recipes and nothing else', async () => {
    await seedOldDevice();
    const own = await ws.recipes.save(draft({ name: 'Guacamole' }));

    expect(await purgeLegacySavedRecipes(ws.store)).toBe(4);

    expect(await ws.store.query('savedRecipes', { includeDeleted: true })).toEqual([]);
    expect(await ws.store.query('savedRecipeCopies')).toEqual([]);
    expect(await ws.store.query('conflicts')).toEqual([]);
    expect(await ws.store.get('meta', META_KEYS.savedUnavailable)).toBeUndefined();
    // The user's own pending recipe is untouched.
    expect(await ws.outbox()).toMatchObject([{ entity: 'recipe', uid: own.uid }]);
    expect(await ws.recipes.get(own.uid)).toBeDefined();
  });

  it('is harmless on a device that never had any, and when run twice', async () => {
    expect(await purgeLegacySavedRecipes(ws.store)).toBe(0);
    await seedOldDevice();
    await purgeLegacySavedRecipes(ws.store);
    expect(await purgeLegacySavedRecipes(ws.store)).toBe(0);
  });

  it('the deletions of saved-recipe links the feed still brings apply without errors', async () => {
    await seedOldDevice();
    await purgeLegacySavedRecipes(ws.store);
    // The server turned the link into a copy and deleted it.
    ws.server.remoteUpsert(LINK, { recipeUid: FOREIGN }, 'saved-recipe');
    ws.server.remoteDelete(LINK);

    const result = await ws.engine.runCycle();

    expect(result).toMatchObject({ outcome: 'completed', failed: 0 });
    expect(await ws.store.query('savedRecipes', { includeDeleted: true })).toEqual([]);
  });
});
