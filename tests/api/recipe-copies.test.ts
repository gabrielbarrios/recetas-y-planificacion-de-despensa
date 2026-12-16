/**
 * Copies of public recipes (API_SPECIFICATION §6): "Guardar" on somebody
 * else's public recipe makes a private, editable recipe of one's own, without
 * places to buy, with its own image file and the credit of its author. The
 * privacy cases (what cannot be copied, and how it answers) are not trimmed.
 */
import type { CustomIngredient, CustomUnit, Plan, Recipe } from '@despensa/types';
import { recipeSchema } from '@despensa/validation';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  allChanges,
  call,
  createStore,
  createUser,
  detailPaths,
  expectError,
  lastSeq,
  type TestUser,
} from '../support/api';
import { uuid } from '../support/ids';
import { createPlan, meal, planData, putPlan } from '../support/plans';
import { searchPublic } from '../support/public-recipes';
import {
  RECIPE_KEYS,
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
  putRecipe,
  recipeData,
  uploadImage,
} from '../support/recipes';

interface CopyMeta {
  resolvedTo: 'existing';
  existingUid: string;
}

async function copy(
  token: string | null,
  sourceUid: string,
  options: { uid?: string; opId?: string | null; body?: unknown } = {},
) {
  const uid = options.uid ?? uuid();
  const opId = options.opId === undefined ? uuid() : options.opId;
  const response = await call<{ data: Recipe; meta?: CopyMeta }>(
    'POST',
    `/recipes/${sourceUid}/copies`,
    { token, ...(opId ? { opId } : {}), body: options.body ?? { data: { uid } } },
  );
  return { ...response, uid, opId: opId ?? '' };
}

async function copyOk(token: string, sourceUid: string): Promise<Recipe> {
  const response = await copy(token, sourceUid);
  if (response.status !== 201) throw new Error(`copy -> ${response.status} ${response.text}`);
  return response.body.data;
}

async function fetchStatus(url: string): Promise<number> {
  return (await fetch(url)).status;
}

let author: TestUser;
let reader: TestUser;
let other: TestUser;

beforeAll(async () => {
  [author, reader, other] = await Promise.all([
    createUser('CopAuthor'),
    createUser('CopReader'),
    createUser('CopOther'),
  ]);
});

const publish = (overrides: Record<string, unknown> = {}) =>
  createRecipe(author.jwt, { visibility: 'public', ...overrides });

describe('POST /recipes/:uid/copies — what the copy holds', () => {
  let original: Recipe;
  let made: Awaited<ReturnType<typeof copy>>;
  let authorIngredient: CustomIngredient;
  let authorUnit: CustomUnit;

  beforeAll(async () => {
    const store = await createStore(author.jwt, 'Mercado secreto del autor');
    authorIngredient = await createIngredient(author.jwt, `Chile chilhuacle ${uuid().slice(0, 6)}`);
    authorUnit = await createUnit(author.jwt, `Puño ${uuid().slice(0, 6)}`, 'Puños');
    const created = await publish({
      name: 'Mole negro del autor',
      servings: 6,
      mealTypes: ['comida', 'cena'],
      durationMinutes: 180,
      difficulty: 'hard',
      cost: 'high',
      videoUrl: 'https://www.youtube.com/shorts/dQw4w9WgXcQ',
      ingredients: [
        line(globalIngredient('Jitomate').uid, '1 1/2', 3, 2, globalUnit('Pieza').uid, store.uid),
        line(authorIngredient.uid, '2/4', 1, 2, authorUnit.uid, store.uid),
      ],
      steps: [{ text: 'Tuesta los chiles.' }, { text: 'Muele todo y fríe.' }],
    });
    const upload = await uploadImage(author.jwt, created.uid, {
      content: fixture('photo.jpg'),
      type: 'image/jpeg',
    });
    expect(upload.status).toBe(200);
    original = upload.body.data;
    made = await copy(reader.jwt, original.uid);
  });

  it('answers 201 with a private recipe of the reader and the credit of the author', () => {
    expect(made.status).toBe(201);
    const recipe = made.body.data;
    expect(Object.keys(recipe).sort()).toEqual(RECIPE_KEYS);
    expect(recipeSchema.safeParse(recipe).success).toBe(true);
    expect(recipe).toMatchObject({
      uid: made.uid,
      version: 1,
      deletedAt: null,
      name: 'Mole negro del autor',
      visibility: 'private',
      servings: 6,
      mealTypes: ['comida', 'cena'],
      durationMinutes: 180,
      difficulty: 'hard',
      cost: 'high',
      steps: [{ text: 'Tuesta los chiles.' }, { text: 'Muele todo y fríe.' }],
      // The video link is kept; only the places to buy are dropped.
      videoUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      owner: { username: reader.username },
      isOwner: true,
      isSaved: false,
      copiedFrom: { recipeUid: original.uid, authorName: author.username },
    });
  });

  it('copies every ingredient line, quantities as written, without places to buy', () => {
    const lines = made.body.data.ingredients;
    expect(lines.map((item) => [item.ingredientName, item.quantity, item.unitName])).toEqual([
      ['Jitomate', { num: 3, den: 2, text: '1 1/2' }, 'Pieza'],
      [authorIngredient.name, { num: 1, den: 2, text: '2/4' }, authorUnit.name],
    ]);
    expect(lines.map((item) => [item.storeUid, item.storeName])).toEqual([
      [null, null],
      [null, null],
    ]);
    expect(made.text).not.toContain('Mercado secreto');
  });

  it('global entries are shared; the author’s custom ones become custom ones of the reader', async () => {
    const [global, custom] = made.body.data.ingredients;
    expect(global?.ingredientUid).toBe(globalIngredient('Jitomate').uid);
    expect(custom?.ingredientUid).not.toBe(authorIngredient.uid);
    expect(custom?.unitUid).not.toBe(authorUnit.uid);
    expect(custom?.unitNamePlural).toBe('Puños');

    const feed = (await allChanges(reader.jwt)).changes;
    const ingredients = changesOf<CustomIngredient>(feed, 'ingredient');
    const units = changesOf<CustomUnit>(feed, 'unit');
    expect(ingredients.map((change) => change.uid)).toContain(custom?.ingredientUid);
    expect(units.map((change) => change.uid)).toContain(custom?.unitUid);
    expect(changesOf<Recipe>(feed, 'recipe').map((change) => change.uid)).toContain(made.uid);
    // The author's own catalog and recipe never enter the reader's feed.
    const uids = feed.map((change) => change.uid);
    expect(uids).not.toContain(authorIngredient.uid);
    expect(uids).not.toContain(original.uid);
    // …and the copy never enters the author's.
    const authorUids = (await allChanges(author.jwt)).changes.map((change) => change.uid);
    expect(authorUids).not.toContain(made.uid);
  });

  it('has an image file of its own', async () => {
    const image = made.body.data.image;
    expect(image).not.toBeNull();
    expect(image?.url).not.toBe(original.image?.url);
    expect(image?.width).toBe(original.image?.width);
    expect(await fetchStatus(image!.url)).toBe(200);
    expect(await fetchStatus(image!.thumbnailUrl)).toBe(200);
  });

  it('isSaved tells the reader they have a copy, in the detail and in the search', async () => {
    expect((await getRecipe(reader.jwt, original.uid)).body.data.isSaved).toBe(true);
    expect((await getRecipe(other.jwt, original.uid)).body.data.isSaved).toBe(false);
    expect((await getRecipe(author.jwt, original.uid)).body.data.isSaved).toBe(false);
    const page = await searchPublic(reader.jwt, { q: 'Mole negro del autor' });
    expect(page.body.data.find((item) => item.uid === original.uid)?.isSaved).toBe(true);
  });
});

describe('POST /recipes/:uid/copies — the reader’s catalog', () => {
  it('reuses a custom entry of the reader with the same normalized name', async () => {
    const suffix = uuid().slice(0, 6);
    const theirs = await createIngredient(author.jwt, `Hoja santa ${suffix}`);
    const mine = await createIngredient(reader.jwt, `HOJA  SANTÁ ${suffix}`.replace('Á', 'A'));
    const recipe = await publish({
      ingredients: [line(theirs.uid, '3', 3, 1, globalUnit('Pieza').uid)],
    });
    const before = (await allChanges(reader.jwt)).cursor;

    const result = await copyOk(reader.jwt, recipe.uid);

    expect(result.ingredients[0]?.ingredientUid).toBe(mine.uid);
    const after = (await allChanges(reader.jwt, 200, before)).changes;
    expect(changesOf(after, 'ingredient')).toEqual([]);
    expect(changesOf(after, 'recipe').map((change) => change.uid)).toEqual([result.uid]);
  });
});

describe('POST /recipes/:uid/copies — idempotency', () => {
  it('the same uid answers the same copy, with or without the same key', async () => {
    const recipe = await publish();
    const first = await copy(reader.jwt, recipe.uid);
    expect(first.status).toBe(201);
    const seq = await lastSeq(reader.jwt);

    const retry = await copy(reader.jwt, recipe.uid, { uid: first.uid, opId: first.opId });
    expect(retry.status).toBe(200);
    expect(retry.body.data).toEqual(first.body.data);
    const otherKey = await copy(reader.jwt, recipe.uid, { uid: first.uid });
    expect(otherKey.status).toBe(200);
    expect(otherKey.body.data).toEqual(first.body.data);
    expect(await lastSeq(reader.jwt)).toBe(seq);
  });

  it('another uid answers the copy that exists, and simultaneous copies make one', async () => {
    const recipe = await publish();
    const responses = await Promise.all([
      copy(reader.jwt, recipe.uid),
      copy(reader.jwt, recipe.uid),
      copy(reader.jwt, recipe.uid),
    ]);
    expect(responses.map((response) => response.status).sort()).toEqual([200, 200, 201]);
    const winner = responses.find((response) => response.status === 201)!;
    for (const response of responses.filter((item) => item.status === 200)) {
      expect(response.body.meta).toEqual({ resolvedTo: 'existing', existingUid: winner.uid });
      expect(response.body.data.uid).toBe(winner.uid);
    }
    const copies = changesOf<Recipe>((await allChanges(reader.jwt)).changes, 'recipe').filter(
      (change) => change.record?.copiedFrom?.recipeUid === recipe.uid,
    );
    expect(copies).toHaveLength(1);
  });

  it('a uid already used by another recipe follows the rules of every write', async () => {
    const recipe = await publish();
    const mine = await createRecipe(reader.jwt);
    const conflict = await copy(reader.jwt, recipe.uid, { uid: mine.uid });
    expectError(conflict, 409, 'VERSION_CONFLICT');

    const hidden = await createRecipe(other.jwt, { name: 'Privada de otra persona' });
    const foreign = await copy(reader.jwt, recipe.uid, { uid: hidden.uid });
    expectError(foreign, 404, 'NOT_FOUND');
    expect(foreign.text).not.toContain('Privada de otra');
  });
});

describe('POST /recipes/:uid/copies — permissions and privacy', () => {
  it('a private, deleted or unknown recipe answers the same 404 and writes nothing', async () => {
    const hidden = await createRecipe(author.jwt, { name: 'Secreto: receta privada' });
    const deleted = await publish({ name: 'Secreto: receta eliminada' });
    expect((await deleteResource('recipes', author.jwt, deleted.uid, deleted.version)).status).toBe(
      204,
    );
    const seq = await lastSeq(reader.jwt);

    const bodies = [];
    for (const sourceUid of [hidden.uid, deleted.uid, uuid()]) {
      const response = await copy(reader.jwt, sourceUid);
      expectError(response, 404, 'NOT_FOUND');
      expect(response.text).not.toContain('Secreto');
      bodies.push(response.body);
    }
    expect(bodies[1]).toEqual(bodies[0]);
    expect(bodies[2]).toEqual(bodies[0]);
    expect(await lastSeq(reader.jwt)).toBe(seq);
  });

  it('an own recipe answers 422; a malformed source uid 404', async () => {
    const mine = await publish();
    const own = await copy(author.jwt, mine.uid);
    expectError(own, 422, 'VALIDATION_ERROR');
    expect(detailPaths(own)).toEqual(['sourceUid']);
    expectError(await copy(reader.jwt, 'no-es-un-uid'), 404, 'NOT_FOUND');
  });

  it('needs a session, an Idempotency-Key and a uid in the body', async () => {
    const recipe = await publish();
    expectError(await copy(null, recipe.uid), 401, 'UNAUTHENTICATED');
    expectError(await copy(reader.jwt, recipe.uid, { opId: null }), 400, 'BAD_REQUEST');
    const noUid = await copy(reader.jwt, recipe.uid, { body: { data: {} } });
    expectError(noUid, 422, 'VALIDATION_ERROR');
    expect(detailPaths(noUid)).toEqual(['uid']);
    expectError(await copy(reader.jwt, recipe.uid, { body: {} }), 422, 'VALIDATION_ERROR');
  });
});

describe('the copy is a recipe of the reader', () => {
  it('editable: copiedFrom survives the edit and cannot be set by the client', async () => {
    const recipe = await publish({ name: 'Tinga original' });
    const mine = await copyOk(reader.jwt, recipe.uid);
    const forged = { recipeUid: uuid(), authorName: 'alguien-mas' };

    const edited = await putRecipe(
      reader.jwt,
      recipeData({ name: 'Mi tinga', copiedFrom: forged, visibility: 'public' }),
      { uid: mine.uid, baseVersion: mine.version },
    );
    expect(edited.status).toBe(200);
    expect(edited.body.data).toMatchObject({
      name: 'Mi tinga',
      visibility: 'public',
      version: 2,
      copiedFrom: { recipeUid: recipe.uid, authorName: author.username },
    });
    // Public now: anybody sees the credit.
    expect((await getRecipe(other.jwt, mine.uid)).body.data.copiedFrom).toEqual({
      recipeUid: recipe.uid,
      authorName: author.username,
    });
  });

  it('deletable: then isSaved is false and the recipe can be copied again', async () => {
    const recipe = await publish();
    const mine = await copyOk(reader.jwt, recipe.uid);
    expect((await deleteResource('recipes', reader.jwt, mine.uid, mine.version)).status).toBe(204);

    expect((await getRecipe(reader.jwt, recipe.uid)).body.data.isSaved).toBe(false);
    const again = await copy(reader.jwt, recipe.uid);
    expect(again.status).toBe(201);
    expect(again.uid).not.toBe(mine.uid);
  });

  it('nobody else can edit or delete it', async () => {
    const recipe = await publish();
    const mine = await copyOk(reader.jwt, recipe.uid);
    expectError(
      await putRecipe(author.jwt, recipeData(), { uid: mine.uid, baseVersion: mine.version }),
      404,
      'NOT_FOUND',
    );
    expectError(
      await deleteResource('recipes', author.jwt, mine.uid, mine.version),
      404,
      'NOT_FOUND',
    );
  });

  it('a copy of a copy credits the recipe copied and its immediate author', async () => {
    const recipe = await publish();
    const mine = await copyOk(reader.jwt, recipe.uid);
    const shared = await putRecipe(reader.jwt, recipeData({ visibility: 'public' }), {
      uid: mine.uid,
      baseVersion: mine.version,
    });
    expect(shared.status).toBe(200);

    const theirs = await copyOk(other.jwt, mine.uid);
    expect(theirs.copiedFrom).toEqual({ recipeUid: mine.uid, authorName: reader.username });
  });
});

describe('the author changes the original', () => {
  it('editing, replacing the image or deleting it leaves the copy untouched', async () => {
    const recipe = await publish({ name: 'Pozole de la autora' });
    const withImage = await uploadImage(author.jwt, recipe.uid, {
      content: fixture('photo.png'),
      type: 'image/png',
    });
    expect(withImage.status).toBe(200);
    const mine = await copyOk(reader.jwt, recipe.uid);
    expect(mine.image).not.toBeNull();

    const renamed = await putRecipe(author.jwt, recipeData({ name: 'Pozole cambiado' }), {
      uid: recipe.uid,
      baseVersion: withImage.body.data.version,
    });
    expect(renamed.status).toBe(200);
    // Replacing the image removes the original's file; then removing it altogether.
    const replaced = await uploadImage(author.jwt, recipe.uid, {
      content: fixture('photo.webp'),
      type: 'image/webp',
    });
    expect(replaced.status).toBe(200);
    expect(await fetchStatus(withImage.body.data.image!.url)).toBe(404);
    const removed = await deleteImage(author.jwt, recipe.uid);
    expect(removed.status).toBe(200);
    expect(
      (await deleteResource('recipes', author.jwt, recipe.uid, removed.body.data.version)).status,
    ).toBe(204);

    const now = await getRecipe(reader.jwt, mine.uid);
    expect(now.status).toBe(200);
    expect(now.body.data).toEqual(mine);
    expect(await fetchStatus(mine.image!.url)).toBe(200);
  });
});

describe('plans and copies', () => {
  it('a plan given the original of a copy the user holds points at the copy', async () => {
    const recipe = await publish({ name: 'Enchiladas del plan' });
    const mine = await copyOk(reader.jwt, recipe.uid);

    const response = await putPlan(
      reader.jwt,
      planData({ meals: [meal('2026-12-07', 'comida', recipe.uid)] }),
    );
    expect(response.status).toBe(201);
    expect(response.body.data.meals).toEqual([
      {
        date: '2026-12-07',
        mealType: 'comida',
        seq: 0,
        recipeUid: mine.uid,
        recipeName: mine.name,
      },
    ]);
  });

  it('the copy is a normal recipe of the plan', async () => {
    const recipe = await publish();
    const mine = await copyOk(reader.jwt, recipe.uid);
    const plan: Plan = await createPlan(reader.jwt, {
      meals: [meal('2026-12-07', 'comida', mine.uid)],
    });
    expect(plan.meals[0]?.recipeUid).toBe(mine.uid);
    // Without a copy, a public recipe of somebody else is still refused.
    const refused = await putPlan(
      other.jwt,
      planData({ meals: [meal('2026-12-07', 'comida', recipe.uid)] }),
    );
    expectError(refused, 422, 'REFERENCE_NOT_FOUND');
  });
});
