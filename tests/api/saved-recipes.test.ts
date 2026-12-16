/**
 * Saved recipes (API_SPECIFICATION §6, TASKS 3.9). Since 14 Dec 2026 saving a
 * recipe makes a copy (POST /recipes/:uid/copies, tests in recipe-copies.test.ts)
 * and the links are a legacy kept for clients older than copies: the routes
 * below still answer as before, so such a client keeps working during the
 * deploy, and every start of the backend converts the live links into copies.
 * The tests of the routes are unchanged on purpose (that compatibility is what
 * they prove); the last block proves the conversion. The privacy cases are the
 * point of this file.
 */
import type { Plan, Recipe, SavedRecipe, ShoppingListItem } from '@despensa/types';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  allChanges,
  call,
  createStore,
  lastSeq,
  createUser,
  detailPaths,
  expectError,
  type TestUser,
} from '../support/api';
import { uuid } from '../support/ids';
import { startBackendOnce } from '../support/migrations';
import { createPlan, meal } from '../support/plans';
import { createList, feedByUid, itemData, PLAN_DAY } from '../support/shopping';
import {
  SAVED_KEYS,
  checkSaved,
  deleteSaved,
  putSaved,
  putSavedRaw,
  saveRecipe,
} from '../support/public-recipes';
import {
  changesOf,
  createIngredient,
  createRecipe,
  deleteResource,
  fixture,
  getRecipe,
  globalIngredient,
  globalUnit,
  line,
  putRecipe,
  recipeData,
  uploadImage,
} from '../support/recipes';

let owner: TestUser;
let reader: TestUser;
let other: TestUser;

beforeAll(async () => {
  [owner, reader, other] = await Promise.all([
    createUser('SavOwner'),
    createUser('SavReader'),
    createUser('SavOther'),
  ]);
});

const publish = (overrides: Record<string, unknown> = {}) =>
  createRecipe(owner.jwt, { visibility: 'public', ...overrides });

async function setVisibility(recipe: Recipe, visibility: 'public' | 'private'): Promise<Recipe> {
  const current = (await getRecipe(owner.jwt, recipe.uid)).body.data;
  const response = await putRecipe(owner.jwt, recipeData({ name: current.name, visibility }), {
    uid: recipe.uid,
    baseVersion: current.version,
  });
  expect(response.status).toBe(200);
  return response.body.data as Recipe;
}

describe('PUT /saved-recipes/:uid', () => {
  it('saves a public recipe of another user and marks it as saved for that user only', async () => {
    const recipe = await publish();
    const response = await putSaved(reader.jwt, recipe.uid);

    expect(response.status).toBe(201);
    expect(Object.keys(response.body.data).sort()).toEqual(SAVED_KEYS);
    expect(response.body.data).toMatchObject({
      uid: response.uid,
      recipeUid: recipe.uid,
      version: 1,
      deletedAt: null,
    });
    expect((await getRecipe(reader.jwt, recipe.uid)).body.data.isSaved).toBe(true);
    expect((await getRecipe(other.jwt, recipe.uid)).body.data.isSaved).toBe(false);
    expect((await getRecipe(owner.jwt, recipe.uid)).body.data.isSaved).toBe(false);
  });

  it('repeating the same operation answers the same record without a new version', async () => {
    const recipe = await publish();
    const first = await putSaved(reader.jwt, recipe.uid);
    const again = await putSaved(reader.jwt, recipe.uid, { uid: first.uid, opId: first.opId });

    expect(again.status).toBeLessThan(300);
    expect(again.body.data).toEqual(first.body.data);
  });

  it('saving again under another uid answers the existing link', async () => {
    const recipe = await publish();
    const first = await saveRecipe(reader.jwt, recipe.uid);
    const second = await putSaved(reader.jwt, recipe.uid);

    expect(second.status).toBe(200);
    expect(second.body.data.uid).toBe(first.uid);
    expect(second.body.meta).toEqual({ resolvedTo: 'existing', existingUid: first.uid });
  });

  it('two simultaneous saves of the same recipe leave one link', async () => {
    const recipe = await publish();
    const responses = await Promise.all([
      putSaved(reader.jwt, recipe.uid),
      putSaved(reader.jwt, recipe.uid),
      putSaved(reader.jwt, recipe.uid),
    ]);

    expect(responses.map((response) => response.status).sort()).toEqual([200, 200, 201]);
    expect(new Set(responses.map((response) => response.body.data.uid)).size).toBe(1);
  });

  it('refuses a private recipe, a deleted one and an unknown one with the same 404', async () => {
    const hidden = await createRecipe(owner.jwt);
    const deleted = await publish();
    expect((await deleteResource('recipes', owner.jwt, deleted.uid, deleted.version)).status).toBe(
      204,
    );

    for (const recipeUid of [hidden.uid, deleted.uid, uuid()]) {
      const response = await putSaved(reader.jwt, recipeUid);
      expectError(response, 404, 'NOT_FOUND');
      // Nothing tells a private recipe apart from one that does not exist.
      expect(response.text).not.toContain(hidden.name);
    }
  });

  it('refuses saving an own recipe, a body without recipeUid and a request without session', async () => {
    const mine = await publish();
    const own = await putSaved(owner.jwt, mine.uid);
    expectError(own, 422, 'VALIDATION_ERROR');
    expect(detailPaths(own)).toContain('recipeUid');

    expectError(await putSavedRaw(reader.jwt, {}), 422, 'VALIDATION_ERROR');
    expectError(await putSaved(null, mine.uid), 401, 'UNAUTHENTICATED');
  });
});

describe('DELETE /saved-recipes/:uid', () => {
  it('removes the link, the recipe stays, and it can be saved again under a new uid', async () => {
    const recipe = await publish();
    const saved = await saveRecipe(reader.jwt, recipe.uid);

    expect((await deleteSaved(reader.jwt, saved.uid, saved.version)).status).toBe(204);
    const after = await getRecipe(reader.jwt, recipe.uid);
    expect(after.status).toBe(200);
    expect(after.body.data.isSaved).toBe(false);

    const again = await putSaved(reader.jwt, recipe.uid);
    expect(again.status).toBe(201);
    expect(again.body.data.uid).not.toBe(saved.uid);
  });

  it('nobody else can remove or overwrite the link of a user', async () => {
    const recipe = await publish();
    const saved = await saveRecipe(reader.jwt, recipe.uid);

    expectError(await deleteSaved(other.jwt, saved.uid, saved.version), 404, 'NOT_FOUND');
    expectError(await deleteSaved(owner.jwt, saved.uid, saved.version), 404, 'NOT_FOUND');
    expectError(await deleteSaved(null, saved.uid, saved.version), 401, 'UNAUTHENTICATED');
    expect((await getRecipe(reader.jwt, recipe.uid)).body.data.isSaved).toBe(true);
  });
});

describe('saved recipes in the change feed', () => {
  it('the link travels only in the feed of who saved it, also when removed', async () => {
    const user = await createUser('SavFeed');
    const recipe = await publish();
    const saved = await saveRecipe(user.jwt, recipe.uid);
    await deleteSaved(user.jwt, saved.uid, saved.version);

    const mine = changesOf<SavedRecipe>((await allChanges(user.jwt)).changes, 'saved-recipe');
    // Created and removed: the feed keeps only the last state, a deletion without record.
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ uid: saved.uid, record: null });
    expect(mine[0]?.deletedAt).not.toBeNull();
    // The recipe itself is somebody else's: it never enters this feed.
    expect(changesOf((await allChanges(user.jwt)).changes, 'recipe')).toEqual([]);

    const ownerLinks = changesOf<SavedRecipe>(
      (await allChanges(owner.jwt)).changes,
      'saved-recipe',
    );
    expect(ownerLinks.filter((change) => change.record?.uid === saved.uid)).toEqual([]);
  });
});

describe('POST /saved-recipes/check', () => {
  it('returns what changed, stays silent about what is current and never leaks stores', async () => {
    const store = await createStore(owner.jwt, 'Mercado privado del dueño');
    const recipe = await publish({
      ingredients: [
        line(globalIngredient('Jitomate').uid, '2', 2, 1, globalUnit('Pieza').uid, store.uid),
      ],
    });
    await saveRecipe(reader.jwt, recipe.uid);

    const stale = await checkSaved(reader.jwt, [{ recipeUid: recipe.uid, version: 0 }]);
    expect(stale.status).toBe(200);
    expect(stale.body.data.unavailable).toEqual([]);
    expect(stale.body.data.updated).toHaveLength(1);
    const copy = stale.body.data.updated[0] as Recipe;
    expect(copy).toMatchObject({ uid: recipe.uid, isOwner: false, isSaved: true });
    expect(copy.ingredients.map((item) => [item.storeUid, item.storeName])).toEqual([[null, null]]);
    expect(stale.text).not.toContain('Mercado privado');

    const current = await checkSaved(reader.jwt, [
      { recipeUid: recipe.uid, version: recipe.version },
    ]);
    expect(current.body.data).toEqual({ updated: [], unavailable: [] });
  });

  it('reports private, deleted and unknown recipes as unavailable, with no content', async () => {
    const hidden = await createRecipe(owner.jwt, { name: 'Secreto de familia del dueño' });
    const deleted = await publish();
    await deleteResource('recipes', owner.jwt, deleted.uid, deleted.version);
    const unknown = uuid();

    const response = await checkSaved(
      reader.jwt,
      [hidden.uid, deleted.uid, unknown].map((recipeUid) => ({ recipeUid, version: 0 })),
    );
    expect(response.status).toBe(200);
    expect(response.body.data.updated).toEqual([]);
    expect([...response.body.data.unavailable].sort()).toEqual(
      [hidden.uid, deleted.uid, unknown].sort(),
    );
    expect(response.text).not.toContain('Secreto de familia');
  });

  it('accepts 500 items, refuses 501 and needs a session', async () => {
    const items = (count: number) =>
      Array.from({ length: count }, () => ({ recipeUid: uuid(), version: 1 }));

    const full = await checkSaved(reader.jwt, items(500));
    expect(full.status).toBe(200);
    expect(full.body.data.unavailable).toHaveLength(500);
    expectError(await checkSaved(reader.jwt, items(501)), 422, 'VALIDATION_ERROR');
    expectError(await checkSaved(null, items(1)), 401, 'UNAUTHENTICATED');
  });
});

describe('the owner takes the recipe back (Q-05)', () => {
  it('made private: who saved it loses access everywhere and the link stays in place', async () => {
    const user = await createUser('SavLose');
    const recipe = await publish({ name: 'Mole de la abuela, receta reservada' });
    const saved = await saveRecipe(user.jwt, recipe.uid);
    const cursor = (await allChanges(user.jwt)).cursor;

    await setVisibility(recipe, 'private');

    expectError(await getRecipe(user.jwt, recipe.uid), 404, 'NOT_FOUND');
    const check = await checkSaved(user.jwt, [{ recipeUid: recipe.uid, version: recipe.version }]);
    expect(check.body.data).toEqual({ updated: [], unavailable: [recipe.uid] });
    expect(check.text).not.toContain('Mole de la abuela');
    // Nothing is written to the saver's feed: only `check` tells.
    expect((await allChanges(user.jwt, 200, cursor)).changes).toEqual([]);
    // The link can still be removed by its owner.
    expect((await deleteSaved(user.jwt, saved.uid, saved.version)).status).toBe(204);
  });

  it('public again: a link that was never removed counts again', async () => {
    const user = await createUser('SavBack');
    const recipe = await publish();
    await saveRecipe(user.jwt, recipe.uid);

    await setVisibility(recipe, 'private');
    const back = await setVisibility(recipe, 'public');

    const detail = await getRecipe(user.jwt, recipe.uid);
    expect(detail.status).toBe(200);
    expect(detail.body.data.isSaved).toBe(true);
    const check = await checkSaved(user.jwt, [{ recipeUid: recipe.uid, version: recipe.version }]);
    expect(check.body.data.unavailable).toEqual([]);
    expect(check.body.data.updated.map((item) => item.version)).toEqual([back.version]);
  });

  it('deleted: unavailable for who saved it', async () => {
    const user = await createUser('SavGone');
    const recipe = await publish();
    await saveRecipe(user.jwt, recipe.uid);

    await deleteResource('recipes', owner.jwt, recipe.uid, recipe.version);

    expectError(await getRecipe(user.jwt, recipe.uid), 404, 'NOT_FOUND');
    const check = await checkSaved(user.jwt, [{ recipeUid: recipe.uid, version: recipe.version }]);
    expect(check.body.data).toEqual({ updated: [], unavailable: [recipe.uid] });
  });
});

describe('every start converts the live links into copies', () => {
  it('copies what is still public, repoints plans and lists, and removes every link', async () => {
    const user = await createUser('SavMigrate');
    const custom = await createIngredient(owner.jwt, `Epazote criollo ${uuid().slice(0, 6)}`);
    const kept = await publish({
      name: 'Tamales para convertir',
      videoUrl: 'https://youtu.be/dQw4w9WgXcQ',
      ingredients: [
        line(custom.uid, '2', 2, 1, globalUnit('Pieza').uid),
        line(globalIngredient('Sal').uid, '1', 1, 1, globalUnit('Pieza').uid),
      ],
    });
    const withImage = await uploadImage(owner.jwt, kept.uid, {
      content: fixture('photo.jpg'),
      type: 'image/jpeg',
    });
    expect(withImage.status).toBe(200);
    const hidden = await publish({ name: 'Se vuelve privada' });
    const gone = await publish({ name: 'Se elimina' });
    const links = [
      await saveRecipe(user.jwt, kept.uid),
      await saveRecipe(user.jwt, hidden.uid),
      await saveRecipe(user.jwt, gone.uid),
    ];
    const plan = await createPlan(user.jwt, { meals: [meal(PLAN_DAY, 'comida', kept.uid)] });
    const list = await createList(user.jwt, plan.uid, [
      itemData({ uid: kept.uid, name: kept.name }),
    ]);
    await setVisibility(hidden, 'private');
    expect((await deleteResource('recipes', owner.jwt, gone.uid, gone.version)).status).toBe(204);

    // A deploy: the backend starts, converts, and its second run finds nothing left.
    const second = await startBackendOnce();
    expect(second).toMatchObject({ skipped: false, copied: 0, removed: 0, failed: 0, done: true });

    const feed = await feedByUid(user.jwt);
    for (const link of links) {
      expect(feed.get(link.uid)).toMatchObject({ entity: 'saved-recipe', record: null });
      expect(feed.get(link.uid)?.deletedAt).not.toBeNull();
    }
    const copies = [...feed.values()]
      .filter((change) => change.entity === 'recipe')
      .map((change) => change.record as unknown as Recipe);
    expect(copies).toHaveLength(1);
    const copy = copies[0]!;
    expect(copy).toMatchObject({
      name: 'Tamales para convertir',
      visibility: 'private',
      isOwner: true,
      // The video link travels with the copy.
      videoUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      copiedFrom: { recipeUid: kept.uid, authorName: owner.username },
    });
    expect(copy.uid).not.toBe(kept.uid);
    expect(copy.image?.url).toBeTruthy();
    expect(copy.image?.url).not.toBe(withImage.body.data.image?.url);
    // The author's custom ingredient became one of the user's.
    expect(copy.ingredients[0]?.ingredientUid).not.toBe(custom.uid);
    expect(feed.get(copy.ingredients[0]!.ingredientUid)?.entity).toBe('ingredient');

    const planNow = feed.get(plan.uid)?.record as unknown as Plan;
    expect(planNow.version).toBe(plan.version + 1);
    expect(planNow.meals).toEqual([
      { date: PLAN_DAY, mealType: 'comida', seq: 0, recipeUid: copy.uid, recipeName: kept.name },
    ]);
    const item = feed.get(list.items[0]!.uid)?.record as unknown as ShoppingListItem;
    expect(item.version).toBe(list.items[0]!.version + 1);
    expect(item.sources.map((source) => source.recipeUid)).toEqual([copy.uid]);

    expect((await getRecipe(user.jwt, kept.uid)).body.data.isSaved).toBe(true);
    // Nothing of the recipes that stopped being available was copied.
    expect(JSON.stringify([...feed.values()])).not.toContain('Se vuelve privada');

    // Another start changes nothing more.
    const seq = await lastSeq(user.jwt);
    const again = await startBackendOnce();
    expect(again).toMatchObject({ copied: 0, reused: 0, removed: 0, failed: 0 });
    expect(await lastSeq(user.jwt)).toBe(seq);
  }, 180_000);

  it('a link to a recipe the user already copied reuses that copy', async () => {
    const user = await createUser('SavReuse');
    const recipe = await publish({ name: 'Ya copiada' });
    const link = await saveRecipe(user.jwt, recipe.uid);
    const made = await call<{ data: Recipe }>('POST', `/recipes/${recipe.uid}/copies`, {
      token: user.jwt,
      opId: uuid(),
      body: { data: { uid: uuid() } },
    });
    expect(made.status).toBe(201);
    const plan = await createPlan(user.jwt, {
      meals: [meal(PLAN_DAY, 'comida', made.body.data.uid)],
    });

    await startBackendOnce();

    const feed = await feedByUid(user.jwt);
    expect(feed.get(link.uid)?.record).toBeNull();
    const copies = changesOf<Recipe>([...feed.values()], 'recipe');
    expect(copies.map((change) => change.uid)).toEqual([made.body.data.uid]);
    expect((feed.get(plan.uid)?.record as unknown as Plan).version).toBe(plan.version);
  }, 180_000);
});
