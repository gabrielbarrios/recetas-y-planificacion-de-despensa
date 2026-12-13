import type { CustomIngredient, CustomUnit, Recipe } from '@despensa/types';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  ISO_RE,
  allChanges,
  createStore,
  createUser,
  deleteStore,
  expectError,
  getChanges,
  lastSeq,
  type TestUser,
} from '../support/api';
import { unique } from '../support/ids';
import {
  changesOf,
  createIngredient,
  createRecipe,
  createUnit,
  deleteImage,
  deleteResource,
  fixture,
  getRecipe,
  globalIngredient,
  globalUnit,
  line,
  putIngredient,
  putRecipe,
  putUnit,
  recipeData,
  uploadImage,
} from '../support/recipes';

describe('GET /sync/changes — Phase 2 entities (API_SPECIFICATION §8)', () => {
  let user: TestUser;
  beforeAll(async () => {
    user = await createUser('RFeed');
  });

  it('a new account has an empty feed: the global catalog never travels in it', async () => {
    const feed = await allChanges(user.jwt);
    expect(feed.changes).toEqual([]);
    expect(feed.cursor).toBe(0);
  });

  it('store, ingredient, unit and recipe arrive in write order, each with the record its PUT returned', async () => {
    const id = unique();
    const store = await createStore(user.jwt, `Mercado ${id}`);
    const ingredient = await createIngredient(user.jwt, `Xoconostle ${id}`);
    const unit = await createUnit(user.jwt, `Canasta ${id}`, `Canastas ${id}`);
    const recipe = await createRecipe(user.jwt, {
      ingredients: [
        line(ingredient.uid, '2/4', 2, 4, unit.uid, store.uid),
        line(globalIngredient('Sal').uid, '1', 1, 1, globalUnit('Pizca').uid),
      ],
    });

    const feed = await allChanges(user.jwt);
    expect(feed.changes.map((change) => [change.entity, change.uid, change.changeSeq])).toEqual([
      ['store', store.uid, 1],
      ['ingredient', ingredient.uid, 2],
      ['unit', unit.uid, 3],
      ['recipe', recipe.uid, 4],
    ]);
    for (const change of feed.changes) {
      expect(Object.keys(change).sort()).toEqual([
        'changeSeq',
        'deletedAt',
        'entity',
        'record',
        'uid',
        'version',
      ]);
      expect(change).toMatchObject({ version: 1, deletedAt: null });
    }
    expect(changesOf<CustomIngredient>(feed.changes, 'ingredient')[0]?.record).toEqual(ingredient);
    expect(changesOf<CustomUnit>(feed.changes, 'unit')[0]?.record).toEqual(unit);
    // The whole recipe, exactly as PUT and GET return it.
    expect(changesOf<Recipe>(feed.changes, 'recipe')[0]?.record).toEqual(recipe);
    expect(feed.cursor).toBe(4);
    expect(await lastSeq(user.jwt)).toBe(4);
  });

  it('a recipe edited several times appears once, with its last state and sequence number', async () => {
    const recipe = await createRecipe(user.jwt);
    const cursor = await lastSeq(user.jwt);
    let latest = recipe;
    for (let version = 1; version <= 3; version += 1) {
      const response = await putRecipe(user.jwt, recipeData({ name: `Edición ${version}` }), {
        uid: recipe.uid,
        baseVersion: version,
      });
      expect(response.status).toBe(200);
      latest = response.body.data;
    }
    const all = changesOf<Recipe>((await allChanges(user.jwt)).changes, 'recipe').filter(
      (change) => change.uid === recipe.uid,
    );
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ version: 4, changeSeq: cursor + 3 });
    expect(all[0]?.record).toEqual(latest);

    // From the cursor a device had before the edits, it gets the recipe again.
    const delta = await allChanges(user.jwt, 200, cursor);
    expect(delta.changes.map((change) => change.uid)).toEqual([recipe.uid]);
    // And nothing once it is up to date.
    expect((await allChanges(user.jwt, 200, delta.cursor)).changes).toEqual([]);
  });

  it('image changes travel through the feed too', async () => {
    const recipe = await createRecipe(user.jwt);
    const cursor = await lastSeq(user.jwt);
    const uploaded = await uploadImage(user.jwt, recipe.uid, { content: fixture('photo.jpg') });
    expect(uploaded.status).toBe(200);
    let delta = await allChanges(user.jwt, 200, cursor);
    expect(delta.changes).toHaveLength(1);
    expect(delta.changes[0]).toMatchObject({ entity: 'recipe', uid: recipe.uid, version: 2 });
    expect((delta.changes[0]?.record as unknown as Recipe).image).toEqual(uploaded.body.data.image);

    await deleteImage(user.jwt, recipe.uid);
    delta = await allChanges(user.jwt, 200, delta.cursor);
    expect(delta.changes).toHaveLength(1);
    expect(delta.changes[0]).toMatchObject({ version: 3 });
    expect((delta.changes[0]?.record as unknown as Recipe).image).toBeNull();
  });

  it('a deleted recipe arrives with record null and its deletedAt', async () => {
    const recipe = await createRecipe(user.jwt);
    const cursor = await lastSeq(user.jwt);
    expect((await deleteResource('recipes', user.jwt, recipe.uid, 1)).status).toBe(204);
    const delta = await allChanges(user.jwt, 200, cursor);
    expect(delta.changes).toEqual([
      {
        entity: 'recipe',
        uid: recipe.uid,
        changeSeq: cursor + 1,
        version: 2,
        deletedAt: expect.stringMatching(ISO_RE),
        record: null,
      },
    ]);
  });

  it('writes that change nothing do not enter the feed: global resolution, 409, 422, replays', async () => {
    const recipe = await createRecipe(user.jwt);
    const cursor = await lastSeq(user.jwt);

    expect((await putIngredient(user.jwt, { name: 'Jitomate' })).status).toBe(200);
    expect((await putUnit(user.jwt, { name: 'kg' })).status).toBe(200);
    expectError(
      await putRecipe(user.jwt, recipeData(), { uid: recipe.uid, baseVersion: 7 }),
      409,
      'VERSION_CONFLICT',
    );
    expectError(await putRecipe(user.jwt, recipeData({ servings: 0 })), 422, 'VALIDATION_ERROR');
    expect((await deleteImage(user.jwt, recipe.uid)).status).toBe(200);

    expect(await lastSeq(user.jwt)).toBe(cursor);
    const page = await getChanges(user.jwt, { cursor });
    expect(page.body.data).toEqual({ changes: [], nextCursor: cursor, hasMore: false });
  });

  it('deleting a store re-emits only the store; a full download then shows the recipe line without it', async () => {
    const store = await createStore(user.jwt, `Pasajera ${unique()}`);
    const recipe = await createRecipe(user.jwt, {
      ingredients: [
        line(globalIngredient('Sal').uid, '1', 1, 1, globalUnit('Pizca').uid, store.uid),
      ],
    });
    const cursor = await lastSeq(user.jwt);
    await deleteStore(user.jwt, store.uid, 1);

    const delta = await allChanges(user.jwt, 200, cursor);
    expect(delta.changes.map((change) => [change.entity, change.uid])).toEqual([
      ['store', store.uid],
    ]);
    const full = changesOf<Recipe>((await allChanges(user.jwt)).changes, 'recipe').find(
      (change) => change.uid === recipe.uid,
    );
    expect(full?.version).toBe(1);
    expect(full?.record?.ingredients[0]).toMatchObject({ storeUid: null, storeName: null });
  });

  it('pages of recipes: every recipe exactly once, in changeSeq order, with ingredients and steps in order', async () => {
    const owner = await createUser('RPage');
    const created: Recipe[] = [];
    for (let index = 0; index < 7; index += 1) {
      created.push(
        await createRecipe(owner.jwt, {
          name: `Paginada ${index}`,
          steps: [{ text: `c-${index}` }, { text: `a-${index}` }, { text: `b-${index}` }],
        }),
      );
    }
    const feed = await allChanges(owner.jwt, 3);
    expect(feed.pages).toBe(3);
    expect(feed.changes.map((change) => change.uid)).toEqual(created.map((recipe) => recipe.uid));
    expect(feed.changes.map((change) => change.record)).toEqual(created);
  });

  it('the feed only has the user own recipes, never public ones of somebody else', async () => {
    const author = await createUser('RPub');
    const shared = await createRecipe(author.jwt, { visibility: 'public', name: 'De otra cocina' });
    const reader = await createUser('RRead');
    expect((await getRecipe(reader.jwt, shared.uid)).status).toBe(200);
    expect((await allChanges(reader.jwt)).changes).toEqual([]);
    const mine = JSON.stringify((await allChanges(user.jwt)).changes);
    expect(mine).not.toContain(shared.uid);
  });

  it('a cursor ahead of lastSeq → 410 CURSOR_EXPIRED', async () => {
    const last = await lastSeq(user.jwt);
    expectError(await getChanges(user.jwt, { cursor: last + 1 }), 410, 'CURSOR_EXPIRED');
  });
});
