import type { CustomIngredient, CustomUnit, Recipe } from '@despensa/types';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  allChanges,
  call,
  createStore,
  createUser,
  expectError,
  lastSeq,
  type StoreRecord,
  type TestUser,
} from '../support/api';
import { unique, uuid } from '../support/ids';
import {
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

let alice: TestUser;
let bob: TestUser;
let store: StoreRecord;
let ingredient: CustomIngredient;
let unit: CustomUnit;
let privateRecipe: Recipe;
let publicRecipe: Recipe;
let deletedPublic: Recipe;
const createOps: Record<string, string> = {};

beforeAll(async () => {
  [alice, bob] = await Promise.all([createUser('Alice'), createUser('Bob')]);
  const id = unique();
  store = await createStore(alice.jwt, `Tiendita de Alice ${id}`);
  ingredient = await createIngredient(alice.jwt, `Secreto de Alice ${id}`);
  unit = await createUnit(alice.jwt, `Medida de Alice ${id}`, `Medidas de Alice ${id}`);
  const ingredients = [
    line(ingredient.uid, '2', 2, 1, unit.uid, store.uid),
    line(globalIngredient('Sal').uid, '1', 1, 1, globalUnit('Pizca').uid),
  ];

  const created = await putRecipe(
    alice.jwt,
    recipeData({ name: `Privada de Alice ${id}`, ingredients }),
  );
  privateRecipe = created.body.data;
  createOps.private = created.opId;

  const shared = await putRecipe(
    alice.jwt,
    recipeData({ name: `Pública de Alice ${id}`, visibility: 'public', ingredients }),
  );
  publicRecipe = shared.body.data;
  createOps.public = shared.opId;
  const uploaded = await uploadImage(alice.jwt, publicRecipe.uid, {
    content: fixture('photo.jpg'),
  });
  if (uploaded.status !== 200) throw new Error(`upload: ${uploaded.status} ${uploaded.text}`);
  publicRecipe = uploaded.body.data;

  deletedPublic = await createRecipe(alice.jwt, {
    name: `Borrada de Alice ${id}`,
    visibility: 'public',
  });
  await deleteResource('recipes', alice.jwt, deletedPublic.uid, 1);
});

describe('permission matrix §11 — without a session', () => {
  it('every Phase 2 route answers 401, with or without a valid body', async () => {
    const uid = publicRecipe.uid;
    const requests = [
      call('GET', '/catalog'),
      call('GET', `/recipes/${uid}`),
      call('GET', `/recipes/${privateRecipe.uid}`),
      putRecipe(null, recipeData()),
      putRecipe(null, recipeData(), { uid, baseVersion: publicRecipe.version }),
      deleteResource('recipes', null, uid, publicRecipe.version),
      putIngredient(null, { name: `Anónimo ${unique()}` }),
      putIngredient(null, { name: 'Jitomate' }),
      deleteResource('ingredients', null, ingredient.uid, 1),
      putUnit(null, { name: `Anónima ${unique()}` }),
      deleteResource('units', null, unit.uid, 1),
      uploadImage(null, uid, { content: fixture('photo.png') }),
      deleteImage(null, uid),
      putRecipe('token-inventado', recipeData()),
      getRecipe('token-inventado', uid),
    ];
    for (const response of await Promise.all(requests)) {
      expectError(response, 401, 'UNAUTHENTICATED');
      expect(response.text).not.toContain('Alice');
    }
    // Nothing changed.
    expect((await getRecipe(alice.jwt, uid)).body.data).toEqual(publicRecipe);
  });
});

describe('permission matrix §11 — private recipe of another user', () => {
  it('reading it is 404, exactly like a uid that does not exist', async () => {
    const missing = await getRecipe(bob.jwt, uuid());
    expectError(missing, 404, 'NOT_FOUND');
    const response = await getRecipe(bob.jwt, privateRecipe.uid);
    expectError(response, 404, 'NOT_FOUND');
    expect(response.body).toEqual(missing.body);
  });

  it('writing it is 404 with every baseVersion and with the owner Idempotency-Key', async () => {
    const missing = await putRecipe(bob.jwt, recipeData(), { baseVersion: 4 });
    expectError(missing, 404, 'NOT_FOUND');
    for (const baseVersion of [0, 1, 2]) {
      for (const opId of [uuid(), createOps.private]) {
        const response = await putRecipe(bob.jwt, recipeData(), {
          uid: privateRecipe.uid,
          baseVersion,
          opId,
        });
        expectError(response, 404, 'NOT_FOUND');
        expect(response.body).toEqual(missing.body);
      }
      expectError(
        await deleteResource('recipes', bob.jwt, privateRecipe.uid, baseVersion),
        404,
        'NOT_FOUND',
      );
    }
  });

  it('its image endpoints are 404, before the file is even looked at', async () => {
    for (const content of [fixture('photo.jpg'), 'esto no es una imagen']) {
      expectError(await uploadImage(bob.jwt, privateRecipe.uid, { content }), 404, 'NOT_FOUND');
    }
    expectError(await deleteImage(bob.jwt, privateRecipe.uid), 404, 'NOT_FOUND');
  });

  it('is untouched and never reached the other user', async () => {
    expect((await getRecipe(alice.jwt, privateRecipe.uid)).body.data).toEqual(privateRecipe);
    const feed = JSON.stringify((await allChanges(bob.jwt)).changes);
    expect(feed).not.toContain('Alice');
    expect(await lastSeq(bob.jwt)).toBe(0);
  });
});

describe('permission matrix §11 — public recipe of another user', () => {
  it('can be read: isOwner false, owner is only the username, stores hidden', async () => {
    const response = await getRecipe(bob.jwt, publicRecipe.uid);
    expect(response.status).toBe(200);
    const recipe = response.body.data;
    expect(recipe).toEqual({
      ...publicRecipe,
      isOwner: false,
      isSaved: false,
      // Stores are private: the reader gets neither the uid nor the name.
      ingredients: publicRecipe.ingredients.map((item) => ({
        ...item,
        storeUid: null,
        storeName: null,
      })),
    });
    expect(recipe.owner).toEqual({ username: alice.username });
    // The owner's custom names are part of the recipe and do travel.
    expect(recipe.ingredients[0]).toMatchObject({
      ingredientName: ingredient.name,
      unitName: unit.name,
    });
    expect(response.text).not.toContain(store.uid);
    expect(response.text).not.toContain(store.name);
    expect(response.text).not.toContain(alice.email);
    // The owner still sees the store.
    expect(publicRecipe.ingredients[0]).toMatchObject({
      storeUid: store.uid,
      storeName: store.name,
    });
  });

  it('cannot be edited nor deleted: 403 with every baseVersion, without leaking `current`', async () => {
    for (const baseVersion of [0, 1, publicRecipe.version, 9]) {
      for (const opId of [uuid(), createOps.public]) {
        const edit = await putRecipe(bob.jwt, recipeData({ name: 'Tomada' }), {
          uid: publicRecipe.uid,
          baseVersion,
          opId,
        });
        expectError(edit, 403, 'FORBIDDEN');
        expect(edit.text).not.toContain(publicRecipe.name);
      }
      expectError(
        await deleteResource('recipes', bob.jwt, publicRecipe.uid, baseVersion),
        403,
        'FORBIDDEN',
      );
    }
  });

  it('its image cannot be replaced nor removed: 403', async () => {
    expectError(
      await uploadImage(bob.jwt, publicRecipe.uid, { content: fixture('photo.png') }),
      403,
      'FORBIDDEN',
    );
    expectError(await deleteImage(bob.jwt, publicRecipe.uid), 403, 'FORBIDDEN');
  });

  it('is untouched, and never enters the reader feed', async () => {
    expect((await getRecipe(alice.jwt, publicRecipe.uid)).body.data).toEqual(publicRecipe);
    const feed = await allChanges(bob.jwt);
    expect(feed.changes).toEqual([]);
    expect(await lastSeq(bob.jwt)).toBe(0);
  });

  it('once deleted it is 404 for everyone else, on every endpoint', async () => {
    expectError(await getRecipe(bob.jwt, deletedPublic.uid), 404, 'NOT_FOUND');
    expectError(
      await putRecipe(bob.jwt, recipeData(), { uid: deletedPublic.uid, baseVersion: 2 }),
      404,
      'NOT_FOUND',
    );
    expectError(await deleteResource('recipes', bob.jwt, deletedPublic.uid, 2), 404, 'NOT_FOUND');
    expectError(
      await uploadImage(bob.jwt, deletedPublic.uid, { content: fixture('photo.png') }),
      404,
      'NOT_FOUND',
    );
    expectError(await deleteImage(bob.jwt, deletedPublic.uid), 404, 'NOT_FOUND');
  });

  it('going back to private hides it again', async () => {
    const recipe = await createRecipe(alice.jwt, { visibility: 'public' });
    expect((await getRecipe(bob.jwt, recipe.uid)).status).toBe(200);
    const hidden = await putRecipe(alice.jwt, recipeData({ visibility: 'private' }), {
      uid: recipe.uid,
      baseVersion: 1,
    });
    expect(hidden.status).toBe(200);
    expectError(await getRecipe(bob.jwt, recipe.uid), 404, 'NOT_FOUND');
    expectError(
      await putRecipe(bob.jwt, recipeData(), { uid: recipe.uid, baseVersion: 2 }),
      404,
      'NOT_FOUND',
    );
  });
});

describe('permission matrix §11 — nothing of another user can be referenced', () => {
  it('their custom ingredient, custom unit and store are REFERENCE_NOT_FOUND in my recipes', async () => {
    const response = await putRecipe(
      bob.jwt,
      recipeData({ ingredients: [line(ingredient.uid, '1', 1, 1, unit.uid, store.uid)] }),
    );
    expectError(response, 422, 'REFERENCE_NOT_FOUND');
    expect(response.text).not.toContain('Alice');
    expect(await lastSeq(bob.jwt)).toBe(0);
  });

  it('there is no listing of recipes: the auto-generated REST routes do not exist', async () => {
    for (const path of [
      '/recipes',
      '/recipes?filters[visibility]=public',
      '/ingredients',
      '/units',
      '/measurement-units',
      '/meal-types',
      `/ingredients/${ingredient.uid}`,
      `/units/${unit.uid}`,
    ]) {
      const response = await call('GET', path, { token: bob.jwt });
      expect(response.status, path).toBe(404);
      expect(response.text).not.toContain('Alice');
    }
  });
});
