// @vitest-environment node
import { META_KEYS, type MetaRow } from '@despensa/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestWorkspace, type TestWorkspace } from '@/test/harness';
import type { SavedRecipeCheckItem } from '../api/public-recipes-api';
import type { LocalSavedLink, SavedRecipeCopy, UnavailableSavedNotice } from '../local/records';
import { SavedRecipesRefresher } from './saved-recipes-refresh';

describe('refreshSavedRecipes', () => {
  let ws: TestWorkspace;

  const links = () => ws.store.query<LocalSavedLink>('savedRecipes', { includeDeleted: true });
  const copies = () => ws.store.query<SavedRecipeCopy>('savedRecipeCopies');
  const notices = async () =>
    (await ws.store.get<MetaRow<UnavailableSavedNotice[]>>('meta', META_KEYS.savedUnavailable))
      ?.value ?? [];
  const checks = () =>
    ws.server
      .callsTo('POST', '/saved-recipes/check')
      .map((call) => (call.body as { items: SavedRecipeCheckItem[] }).items);

  /** A recipe of somebody else, saved and confirmed by the server. */
  const saveAndSync = async (name: string) => {
    const recipe = ws.server.publishForeign({ name });
    await ws.savedRecipes.save(recipe);
    await ws.engine.runCycle();
    return recipe;
  };

  beforeEach(async () => {
    ws = createTestWorkspace();
    await ws.catalog.seed();
  });

  afterEach(async () => {
    await ws.store.destroy();
  });

  it('asks with the versions it holds and changes nothing when all are current', async () => {
    const recipe = await saveAndSync('Mole de olla');

    const result = await ws.refreshSaved();

    expect(checks()).toEqual([[{ recipeUid: recipe.uid, version: 1 }]]);
    expect(result).toEqual({ updated: 0, unavailable: [] });
    expect(await copies()).toMatchObject([{ name: 'Mole de olla', version: 1 }]);
  });

  it('does not call the server when nothing is saved', async () => {
    expect(await ws.refreshSaved()).toEqual({ updated: 0, unavailable: [] });
    expect(checks()).toEqual([]);
  });

  it('replaces the copy of a recipe its author changed', async () => {
    const recipe = await saveAndSync('Mole de olla');
    ws.server.updateForeign(recipe.uid, { name: 'Mole de olla con elote', servings: 8 });

    const result = await ws.refreshSaved();

    expect(result).toEqual({ updated: 1, unavailable: [] });
    expect(await copies()).toMatchObject([
      { uid: recipe.uid, name: 'Mole de olla con elote', servings: 8, version: 2, isSaved: true },
    ]);
    expect(await links()).toHaveLength(1);
  });

  it('downloads the copy of a recipe saved on another device', async () => {
    const recipe = ws.server.publishForeign({ name: 'Tinga' });
    ws.server.remoteUpsert(
      'a0000000-0000-4000-8000-000000000001',
      { recipeUid: recipe.uid },
      'saved-recipe',
    );
    await ws.engine.runCycle();
    // The link came through the feed; recipes of others do not.
    expect(await ws.savedRecipes.listSaved()).toEqual([]);

    await ws.refreshSaved();

    expect(checks()).toEqual([[{ recipeUid: recipe.uid, version: 0 }]]);
    expect((await ws.savedRecipes.listSaved()).map((item) => item.name)).toEqual(['Tinga']);
  });

  it('unavailable: the link stays, the content leaves the device and the user is told once', async () => {
    const gone = await saveAndSync('Mole de olla');
    await saveAndSync('Tinga');
    ws.server.hideForeign(gone.uid);

    const result = await ws.refreshSaved();

    expect(result).toEqual({ updated: 0, unavailable: [gone.uid] });
    expect(await ws.store.get<SavedRecipeCopy>('savedRecipeCopies', gone.uid)).toMatchObject({
      name: 'Mole de olla',
      unavailable: true,
      ingredients: [],
      steps: [],
      image: null,
    });
    expect(
      (await ws.savedRecipes.listSaved()).map((item) => [item.name, item.unavailable]),
    ).toEqual([
      ['Tinga', false],
      ['Mole de olla', true],
    ]);
    expect(await notices()).toEqual([{ recipeUid: gone.uid, name: 'Mole de olla' }]);
    // The link is the user's to remove (API_SPECIFICATION §6).
    expect(await links()).toHaveLength(2);
    expect(await ws.outbox()).toEqual([]);

    // Asked again without a version; nothing new to tell.
    await ws.savedRecipes.acknowledgeUnavailable([gone.uid]);
    await ws.refreshSaved();
    expect(checks().at(-1)).toContainEqual({ recipeUid: gone.uid, version: 0 });
    expect(await notices()).toEqual([]);
  });

  it('public again: the copy comes back and the mark goes away', async () => {
    const recipe = await saveAndSync('Mole de olla');
    ws.server.hideForeign(recipe.uid);
    await ws.refreshSaved();
    ws.server.showForeign(recipe.uid);

    const result = await ws.refreshSaved();

    expect(result).toEqual({ updated: 1, unavailable: [] });
    const [saved] = await ws.savedRecipes.listSaved();
    expect(saved).toMatchObject({ name: 'Mole de olla', unavailable: false, version: 3 });
    expect(saved?.steps).toEqual(recipe.steps);
  });

  it('an unavailable recipe can be taken out of the saved ones', async () => {
    const recipe = await saveAndSync('Mole de olla');
    ws.server.hideForeign(recipe.uid);
    await ws.refreshSaved();

    await ws.savedRecipes.unsave(recipe.uid);
    const cycle = await ws.engine.runCycle();

    expect(cycle).toMatchObject({ outcome: 'completed', failed: 0 });
    expect(ws.server.callsTo('DELETE', '/saved-recipes/')).toHaveLength(1);
    expect(await links()).toEqual([]);
    expect(await copies()).toEqual([]);
    // Not saved any more, so it does not come back with the recipe.
    ws.server.showForeign(recipe.uid);
    await ws.refreshSaved();
    expect(await ws.savedRecipes.listSaved()).toEqual([]);
  });

  it('the recipes of the day never include an unavailable one', async () => {
    const uids: string[] = [];
    for (let index = 1; index <= 8; index += 1)
      uids.push((await saveAndSync(`Ajena ${index}`)).uid);
    const hidden = uids[7] as string;
    ws.server.hideForeign(hidden);
    await ws.refreshSaved();

    const selection = await ws.recipes.dailySelection(new Date(2026, 11, 10), () => 0.999);

    expect(selection).toHaveLength(6);
    expect(selection).not.toContain(hidden);
  });

  it('taken out on another device: the copy goes without any notice', async () => {
    const recipe = await saveAndSync('Mole de olla');
    const [link] = await links();
    if (!link) throw new Error('The link was not stored.');
    ws.server.remoteDelete(link.uid);
    await ws.engine.runCycle();

    const result = await ws.refreshSaved();

    expect(result).toEqual({ updated: 0, unavailable: [] });
    expect(checks()).toEqual([]);
    expect(await copies()).toEqual([]);
    expect(await notices()).toEqual([]);
    expect(ws.server.foreign.get(recipe.uid)?.visible).toBe(true);
  });

  it('leaves alone a link whose change has not been sent yet', async () => {
    const recipe = ws.server.publishForeign({ name: 'Mole de olla' });
    await ws.savedRecipes.save(recipe);
    ws.server.hideForeign(recipe.uid);

    const result = await ws.refreshSaved();

    expect(checks()).toEqual([]);
    expect(result).toEqual({ updated: 0, unavailable: [] });
    expect(await ws.savedRecipes.listSaved()).toHaveLength(1);
  });

  it('a save the server refused because the recipe is gone is cleaned up and told', async () => {
    const recipe = ws.server.publishForeign({ name: 'Mole de olla' });
    await ws.savedRecipes.save(recipe);
    ws.server.hideForeign(recipe.uid);
    const cycle = await ws.engine.runCycle();
    expect(cycle.failed).toBe(1);

    const result = await ws.refreshSaved();

    expect(result.unavailable).toEqual([recipe.uid]);
    expect(await links()).toEqual([]);
    expect(await copies()).toEqual([]);
    expect(await ws.outbox()).toEqual([]);
    expect(await notices()).toEqual([{ recipeUid: recipe.uid, name: 'Mole de olla' }]);
  });

  it('an answer about a recipe taken out meanwhile does not bring its copy back', async () => {
    const recipe = await saveAndSync('Mole de olla');
    ws.server.updateForeign(recipe.uid, { name: 'Mole nuevo' });
    ws.server.intercept(async (call, proceed) => {
      if (call.path === '/saved-recipes/check') await ws.savedRecipes.unsave(recipe.uid);
      return proceed();
    });

    const result = await ws.refreshSaved();

    expect(result.updated).toBe(0);
    expect(await copies()).toEqual([]);
  });

  it('the notices are forgotten once the user was told', async () => {
    const first = await saveAndSync('Mole de olla');
    const second = await saveAndSync('Tinga');
    ws.server.hideForeign(first.uid);
    ws.server.hideForeign(second.uid);
    await ws.refreshSaved();
    expect(await notices()).toHaveLength(2);

    await ws.savedRecipes.acknowledgeUnavailable([first.uid]);
    expect(await notices()).toEqual([{ recipeUid: second.uid, name: 'Tinga' }]);
    await ws.savedRecipes.acknowledgeUnavailable([second.uid]);
    expect(await notices()).toEqual([]);
  });

  it('rejects when the server cannot be asked, changing nothing', async () => {
    await saveAndSync('Mole de olla');
    ws.server.intercept((call, proceed) => {
      if (call.path === '/saved-recipes/check') throw new TypeError('Failed to fetch');
      return proceed();
    });

    await expect(ws.refreshSaved()).rejects.toBeDefined();
    expect(await copies()).toHaveLength(1);
  });

  it('asks in groups of at most 500 recipes', async () => {
    const items = Array.from({ length: 501 }, (_, index) => ({
      recipeUid: `b0000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
      version: 1,
    }));

    const answer = await ws.publicRecipes.checkSaved(items);

    expect(checks().map((group) => group.length)).toEqual([500, 1]);
    expect(answer.unavailable).toHaveLength(501);
  });

  describe('SavedRecipesRefresher', () => {
    it('a failed refresh does not reject and the next one works', async () => {
      await saveAndSync('Mole de olla');
      const api = { checkSaved: vi.fn(ws.publicRecipes.checkSaved.bind(ws.publicRecipes)) };
      api.checkSaved.mockRejectedValueOnce(new Error('offline'));
      const refresher = new SavedRecipesRefresher({
        store: ws.store,
        api,
        repository: ws.savedRecipes,
      });

      await expect(refresher.refresh()).resolves.toBeUndefined();
      await refresher.refresh();

      expect(api.checkSaved).toHaveBeenCalledTimes(2);
    });

    it('never runs two at once: a request made meanwhile runs right after', async () => {
      await saveAndSync('Mole de olla');
      const refresher = new SavedRecipesRefresher({
        store: ws.store,
        api: ws.publicRecipes,
        repository: ws.savedRecipes,
      });

      const first = refresher.refresh();
      const second = refresher.refresh();
      await Promise.all([first, second]);

      expect(second).toBe(first);
      expect(checks()).toHaveLength(2);
    });
  });
});
