// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestWorkspace, draft, type TestWorkspace } from '@/test/harness';
import type { LocalSavedLink, SavedRecipeCopy } from '../local/records';
import { OwnRecipeError } from './saved-recipes-repository';

describe('SavedRecipesRepository', () => {
  let ws: TestWorkspace;

  const links = () => ws.store.query<LocalSavedLink>('savedRecipes', { includeDeleted: true });
  const copies = () => ws.store.query<SavedRecipeCopy>('savedRecipeCopies');
  const paths = (method: string) =>
    ws.server.calls.filter((call) => call.method === method).map((call) => call.path);

  beforeEach(async () => {
    ws = createTestWorkspace();
    await ws.catalog.seed();
  });

  afterEach(async () => {
    await ws.store.destroy();
  });

  it('saving writes the link and a full copy on the device and queues the link', async () => {
    const recipe = ws.server.publishForeign({ name: 'Mole de olla' });

    await ws.savedRecipes.save(recipe);

    expect(await links()).toMatchObject([
      { recipeUid: recipe.uid, version: 0, syncState: 'pending', deletedAt: null },
    ]);
    expect(await copies()).toMatchObject([
      { uid: recipe.uid, name: 'Mole de olla', isSaved: true, isOwner: false },
    ]);
    expect((await copies())[0]?.steps).toEqual(recipe.steps);
    expect(await ws.outbox()).toMatchObject([
      {
        entity: 'saved-recipe',
        type: 'upsert',
        baseVersion: 0,
        payload: { recipeUid: recipe.uid },
      },
    ]);
    // Nothing went to the network: the sync engine does that.
    expect(ws.server.calls).toEqual([]);
  });

  it('the engine sends PUT /saved-recipes/:uid with the recipe and confirms the link', async () => {
    const recipe = ws.server.publishForeign();
    await ws.savedRecipes.save(recipe);
    const [link] = await links();

    const result = await ws.engine.runCycle();

    expect(result).toMatchObject({ outcome: 'completed', pushed: 1, failed: 0 });
    const [put] = ws.server.callsTo('PUT', '/saved-recipes/');
    expect(put?.path).toBe(`/saved-recipes/${link?.uid}`);
    expect(put?.body).toEqual({ baseVersion: 0, data: { recipeUid: recipe.uid } });
    expect(put?.headers.get('Idempotency-Key')).toBeTruthy();
    expect(await links()).toMatchObject([{ uid: link?.uid, version: 1, syncState: 'synced' }]);
    expect(await ws.outbox()).toEqual([]);
  });

  it('lists saved recipes with the state of their link', async () => {
    const first = ws.server.publishForeign({ name: 'Mole de olla' });
    const second = ws.server.publishForeign({ name: 'Tinga' });
    await ws.savedRecipes.save(first);
    await ws.engine.runCycle();
    await ws.savedRecipes.save(second);

    const saved = await ws.savedRecipes.listSaved();

    expect(saved.map((recipe) => [recipe.name, recipe.syncState])).toEqual([
      ['Tinga', 'pending'],
      ['Mole de olla', 'synced'],
    ]);
    expect(saved.every((recipe) => recipe.isSaved && !recipe.isOwner && recipe.savedUid)).toBe(
      true,
    );
  });

  it('never keeps the stores of the author', async () => {
    const recipe = ws.server.publishForeign();
    const [line] = recipe.ingredients;
    if (!line) throw new Error('The fake recipe has no ingredients.');

    await ws.savedRecipes.save({
      ...recipe,
      ingredients: [{ ...line, storeUid: 'a-store', storeName: 'Mercado de Lucía' }],
    });

    expect((await copies())[0]?.ingredients[0]).toMatchObject({ storeUid: null, storeName: null });
  });

  it('refuses to save a recipe of the user', async () => {
    const own = ws.server.publishForeign();

    await expect(ws.savedRecipes.save({ ...own, isOwner: true })).rejects.toBeInstanceOf(
      OwnRecipeError,
    );
    expect(await links()).toEqual([]);
    expect(await ws.outbox()).toEqual([]);
  });

  it('saving again only refreshes the copy', async () => {
    const recipe = ws.server.publishForeign({ name: 'Mole de olla' });
    await ws.savedRecipes.save(recipe);

    await ws.savedRecipes.save({ ...recipe, name: 'Mole de olla de la abuela', version: 2 });

    expect(await links()).toHaveLength(1);
    expect(await ws.outbox()).toHaveLength(1);
    expect(await copies()).toMatchObject([{ name: 'Mole de olla de la abuela', version: 2 }]);
  });

  it('taking out a recipe that was never sent cancels the save', async () => {
    const recipe = ws.server.publishForeign();
    await ws.savedRecipes.save(recipe);

    expect(await ws.savedRecipes.unsave(recipe.uid)).toBe(true);

    expect(await links()).toEqual([]);
    expect(await copies()).toEqual([]);
    expect(await ws.outbox()).toEqual([]);
    await ws.engine.runCycle();
    expect(paths('PUT')).toEqual([]);
    expect(paths('DELETE')).toEqual([]);
  });

  it('taking out a synced one removes the copy at once and sends DELETE', async () => {
    const recipe = ws.server.publishForeign();
    await ws.savedRecipes.save(recipe);
    await ws.engine.runCycle();
    const [link] = await links();

    await ws.savedRecipes.unsave(recipe.uid);

    expect(await ws.savedRecipes.listSaved()).toEqual([]);
    expect(await copies()).toEqual([]);
    expect(await ws.outbox()).toMatchObject([{ type: 'delete', uid: link?.uid, baseVersion: 1 }]);

    await ws.engine.runCycle();
    const [sent] = ws.server.callsTo('DELETE', '/saved-recipes/');
    expect(sent?.path).toBe(`/saved-recipes/${link?.uid}`);
    expect(sent?.query.get('baseVersion')).toBe('1');
    expect(await links()).toEqual([]);
    // The original is untouched.
    expect(ws.server.foreign.get(recipe.uid)?.visible).toBe(true);
  });

  it('says so when there was nothing to take out', async () => {
    expect(await ws.savedRecipes.unsave('f0000000-0000-4000-8000-000000000099')).toBe(false);
  });

  it('adopts the link the server already had for that recipe', async () => {
    const recipe = ws.server.publishForeign();
    const existing = 'a0000000-0000-4000-8000-000000000001';
    // Saved from another device; this one has not downloaded it yet.
    ws.server.remoteUpsert(existing, { recipeUid: recipe.uid }, 'saved-recipe');
    await ws.savedRecipes.save(recipe);

    await ws.engine.runCycle();

    expect(await links()).toMatchObject([
      { uid: existing, recipeUid: recipe.uid, syncState: 'synced' },
    ]);
    expect(await ws.savedRecipes.listSaved()).toHaveLength(1);
    expect(await ws.outbox()).toEqual([]);
  });

  it('a link the server no longer has counts as taken out', async () => {
    const recipe = ws.server.publishForeign();
    await ws.savedRecipes.save(recipe);
    await ws.engine.runCycle();
    const [link] = await links();
    if (!link) throw new Error('The link was not stored.');
    ws.server.records.delete(link.uid);

    await ws.savedRecipes.unsave(recipe.uid);
    const result = await ws.engine.runCycle();

    expect(result).toMatchObject({ outcome: 'completed', failed: 0 });
    expect(await ws.outbox()).toEqual([]);
    expect(await links()).toEqual([]);
  });

  it('the recipes of the day are picked among own and saved ones', async () => {
    for (let index = 1; index <= 4; index += 1) {
      await ws.recipes.save(draft({ name: `Propia ${index}` }));
    }
    const saved: string[] = [];
    for (let index = 1; index <= 4; index += 1) {
      const recipe = ws.server.publishForeign({ name: `Ajena ${index}` });
      await ws.savedRecipes.save(recipe);
      saved.push(recipe.uid);
    }

    // Always the last candidate: the saved ones come after the user's own.
    const selection = await ws.recipes.dailySelection(new Date(2026, 11, 10), () => 0.999);

    expect(selection).toHaveLength(6);
    expect(selection?.filter((uid) => saved.includes(uid))).toHaveLength(4);
    expect(await ws.recipes.dailySelection(new Date(2026, 11, 10))).toEqual(selection);
  });
});
