import { MemoryLocalStore } from '@despensa/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isApiError } from '@/data/api/errors';
import { draft, createTestWorkspace, type TestWorkspace } from '@/test/harness';
import { RecipeNotSyncedError, RecipeSharing, sharedRecipeUrl } from './recipe-sharing';

describe('sharing a recipe by link', () => {
  let ws: TestWorkspace;

  beforeEach(async () => {
    ws = createTestWorkspace({ store: new MemoryLocalStore() });
    await ws.catalog.seed();
  });

  afterEach(async () => {
    await ws.store.destroy();
  });

  const syncedRecipe = async (overrides = {}) => {
    const recipe = await ws.recipes.save(draft(overrides));
    await ws.engine.runCycle();
    const stored = await ws.recipes.get(recipe.uid);
    if (!stored) throw new Error('No recipe');
    return stored;
  };

  it('builds the address of the shared page', () => {
    expect(sharedRecipeUrl('https://despensa.test/', 'abc')).toBe(
      'https://despensa.test/receta-compartida/?t=abc',
    );
  });

  it('creates the link, writes it on the device at once and asks for a sync', async () => {
    const recipe = await syncedRecipe();
    const requestSync = vi.fn();
    const sharing = new RecipeSharing({ api: ws.sharedRecipes, recipes: ws.recipes, requestSync });

    const share = await sharing.share(recipe);

    expect(share.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect((await ws.recipes.get(recipe.uid))?.share).toEqual(share);
    expect(requestSync).toHaveBeenCalledTimes(1);
    // Not a content change: nothing is queued.
    expect(await ws.outbox()).toEqual([]);
    // The feed brings the same link: it stays.
    await ws.engine.runCycle();
    expect((await ws.recipes.get(recipe.uid))?.share).toEqual(share);
  });

  it('a second share answers the same link', async () => {
    const recipe = await syncedRecipe();
    const first = await ws.recipeSharing.share(recipe);
    const second = await ws.recipeSharing.share(recipe);
    expect(second.token).toBe(first.token);
  });

  it('stops sharing: the link is gone here and on the server', async () => {
    const recipe = await syncedRecipe();
    await ws.recipeSharing.share(recipe);

    await ws.recipeSharing.unshare(recipe);

    expect((await ws.recipes.get(recipe.uid))?.share).toBeNull();
    expect(ws.server.callsTo('DELETE', `/recipes/${recipe.uid}/share`)).toHaveLength(1);
    await ws.engine.runCycle();
    expect((await ws.recipes.get(recipe.uid))?.share).toBeNull();
  });

  it('refuses a recipe that has not reached the server, without asking it', async () => {
    const recipe = await ws.recipes.save(draft());
    await expect(ws.recipeSharing.share(recipe)).rejects.toBeInstanceOf(RecipeNotSyncedError);
    expect(ws.server.callsTo('PUT', `/recipes/${recipe.uid}/share`)).toEqual([]);
  });

  it('editing the recipe keeps its link', async () => {
    const recipe = await syncedRecipe();
    const share = await ws.recipeSharing.share(recipe);

    await ws.recipes.save(draft({ name: 'Guacamole picante' }), { uid: recipe.uid });

    expect((await ws.recipes.get(recipe.uid))?.share).toEqual(share);
    await ws.engine.runCycle();
    expect(await ws.recipes.get(recipe.uid)).toMatchObject({ name: 'Guacamole picante', share });
  });
});

describe('saving a copy from a shared link', () => {
  let ws: TestWorkspace;

  beforeEach(async () => {
    ws = createTestWorkspace({ store: new MemoryLocalStore() });
    await ws.catalog.seed();
  });

  afterEach(async () => {
    await ws.store.destroy();
  });

  it('reads the recipe without a session, as other users see it', async () => {
    const mole = ws.server.publishForeign({ name: 'Mole', visibility: 'private' });
    const token = ws.server.shareForeignRecipe(mole.uid);
    ws.api.setAccessToken(null);

    const shared = await ws.sharedRecipes.get(token, { signedIn: false });

    expect(shared).toMatchObject({
      recipe: { name: 'Mole', share: null },
      ownerName: 'lucia',
      isOwner: false,
      copyUid: null,
    });
    const [call] = ws.server.callsTo('GET', `/shared-recipes/${token}`);
    expect(call?.headers.get('Authorization')).toBeNull();
  });

  it('keeps the copy as one of the user own recipes, already synced, with the same uid on retry', async () => {
    const mole = ws.server.publishForeign({ name: 'Mole', visibility: 'private' });
    const token = ws.server.shareForeignRecipe(mole.uid);
    let fail = true;
    ws.server.intercept((call, proceed) => {
      if (call.method !== 'POST' || !fail) return proceed();
      fail = false;
      // The server made the copy but the answer never arrived.
      proceed();
      throw new TypeError('Failed to fetch');
    });

    await expect(ws.recipeCopies.saveShared(token)).rejects.toThrow();
    const copy = await ws.recipeCopies.saveShared(token);

    const posts = ws.server.callsTo('POST', `/shared-recipes/${token}/copies`);
    expect(posts).toHaveLength(2);
    expect(posts[0]?.headers.get('Idempotency-Key')).toBe(posts[1]?.headers.get('Idempotency-Key'));
    expect(posts[0]?.body).toEqual(posts[1]?.body);
    expect(copy).toMatchObject({
      name: 'Mole',
      isOwner: true,
      syncState: 'synced',
      copiedFrom: { recipeUid: mole.uid, authorName: 'lucia' },
    });
    expect((await ws.recipes.list()).map((recipe) => recipe.uid)).toEqual([copy.uid]);
    expect(await ws.outbox()).toEqual([]);
  });

  it('a user who already has a copy gets that one back', async () => {
    const mole = ws.server.publishForeign({ name: 'Mole' });
    const token = ws.server.shareForeignRecipe(mole.uid);
    const first = await ws.recipeCopies.save(mole);

    const again = await ws.recipeCopies.saveShared(token);

    expect(again.uid).toBe(first.uid);
    expect(await ws.recipes.list()).toHaveLength(1);
    expect((await ws.sharedRecipes.get(token, { signedIn: true })).copyUid).toBe(first.uid);
  });

  it('a revoked link answers 404', async () => {
    const mole = ws.server.publishForeign();
    const token = ws.server.shareForeignRecipe(mole.uid);
    ws.server.revokeForeignRecipe(token);

    const error = await ws.recipeCopies.saveShared(token).catch((cause: unknown) => cause);

    expect(isApiError(error) && error.status).toBe(404);
  });
});
