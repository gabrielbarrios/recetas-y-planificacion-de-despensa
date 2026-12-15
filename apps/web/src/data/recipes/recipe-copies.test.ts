import { MemoryLocalStore } from '@despensa/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isApiError, isNetworkError } from '@/data/api/errors';
import { createTestWorkspace, type TestWorkspace } from '@/test/harness';
import { OwnRecipeError, RecipeCopies } from './recipe-copies';

describe('RecipeCopies', () => {
  let ws: TestWorkspace;

  beforeEach(async () => {
    ws = createTestWorkspace({ store: new MemoryLocalStore() });
    await ws.catalog.seed();
  });

  afterEach(async () => {
    await ws.store.destroy();
  });

  it('asks the server for a copy and keeps it as one of the user own recipes, already synced', async () => {
    const mole = ws.server.publishForeign({
      name: 'Mole de olla',
      owner: { username: 'lucia' },
      image: {
        url: '/uploads/mole.webp',
        thumbnailUrl: '/uploads/t_mole.webp',
        width: 1,
        height: 1,
      },
    });
    const requestSync = vi.fn();
    const copies = new RecipeCopies({ api: ws.publicRecipes, recipes: ws.recipes, requestSync });

    const copy = await copies.save(mole);

    expect(copy).toMatchObject({
      name: 'Mole de olla',
      visibility: 'private',
      isOwner: true,
      syncState: 'synced',
      copiedFrom: { recipeUid: mole.uid, authorName: 'lucia' },
    });
    expect(copy.uid).not.toBe(mole.uid);
    // A picture of its own, and no places to buy.
    expect(copy.image?.url).not.toBe('/uploads/mole.webp');
    expect(copy.ingredients.every((item) => item.storeUid === null)).toBe(true);
    expect(await ws.outbox()).toEqual([]);
    expect(requestSync).toHaveBeenCalledTimes(1);

    // The feed brings the same copy: still one recipe, not a duplicate.
    await ws.engine.runCycle();
    expect((await ws.recipes.list()).map((recipe) => recipe.uid)).toEqual([copy.uid]);
  });

  it('refuses one of the user own recipes without asking the server', async () => {
    await expect(ws.recipeCopies.save({ uid: 'x', isOwner: true })).rejects.toBeInstanceOf(
      OwnRecipeError,
    );
    expect(ws.server.callsTo('POST', '/recipes/')).toEqual([]);
  });

  it('without a connection it fails and stores nothing; the retry reuses uid and key', async () => {
    const mole = ws.server.publishForeign();
    ws.server.intercept(() => {
      throw new TypeError('offline');
    });
    const failure = await ws.recipeCopies.save(mole).catch((error: unknown) => error);
    expect(isNetworkError(failure)).toBe(true);
    expect(await ws.recipes.list()).toEqual([]);

    ws.server.intercept(null);
    await ws.recipeCopies.save(mole);
    const [first, second] = ws.server.callsTo('POST', `/recipes/${mole.uid}/copies`);
    expect(second?.headers.get('Idempotency-Key')).toBe(first?.headers.get('Idempotency-Key'));
    expect(second?.body).toEqual(first?.body);
  });

  it('a recipe that is no longer public answers 404 and nothing is stored', async () => {
    const mole = ws.server.publishForeign();
    ws.server.hideForeign(mole.uid);

    const failure = await ws.recipeCopies.save(mole).catch((error: unknown) => error);

    expect(isApiError(failure) && failure.status).toBe(404);
    expect(await ws.recipes.list()).toEqual([]);
  });

  it('a newer version of the copy already on the device is kept', async () => {
    const copy = await ws.recipeCopies.save(ws.server.publishForeign());
    await ws.store.put('recipes', { ...copy, name: 'Editada en otro lado', version: 5 });

    const kept = await ws.recipes.adoptCopy({ ...copy, version: 1 } as never);

    expect(kept).toMatchObject({ name: 'Editada en otro lado', version: 5 });
  });

  it('observeCopies maps each original to the user copy, and forgets deleted ones', async () => {
    const mole = ws.server.publishForeign();
    const copy = await ws.recipeCopies.save(mole);
    const seen: Array<ReadonlyMap<string, unknown>> = [];
    const stop = ws.recipes.observeCopies((copies) => seen.push(copies));
    await vi.waitFor(() => expect(seen.at(-1)?.get(mole.uid)).toMatchObject({ uid: copy.uid }));

    await ws.recipes.remove(copy.uid);
    await vi.waitFor(() => expect(seen.at(-1)?.has(mole.uid)).toBe(false));
    stop();
  });
});
