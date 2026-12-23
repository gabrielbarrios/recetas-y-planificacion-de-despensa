import type { Recipe } from '@despensa/types';
import { recipeSchema } from '@despensa/validation';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  ISO_RE,
  call,
  createStore,
  createUser,
  deleteStore,
  detailPaths,
  expectError,
  lastSeq,
  type ErrorBody,
  type TestUser,
} from '../support/api';
import { unique, uuid } from '../support/ids';
import {
  RECIPE_KEYS,
  RECIPE_LINE_KEYS,
  createIngredient,
  createRecipe,
  createUnit,
  deleteResource,
  getRecipe,
  globalIngredient,
  globalUnit,
  line,
  putIngredient,
  putRecipe,
  recipeData,
} from '../support/recipes';

let user: TestUser;

beforeAll(async () => {
  user = await createUser('Rec');
});

const JITOMATE = globalIngredient('Jitomate');
const SAL = globalIngredient('Sal');
const ARROZ = globalIngredient('Arroz');
const KG = globalUnit('Kilogramo');
const PIEZA = globalUnit('Pieza');
const TAZA = globalUnit('Taza');

function currentOf(response: { body: unknown }): Recipe {
  return ((response.body as ErrorBody).error.details as { current: Recipe }).current;
}

describe('PUT /recipes/:uid — create (API_SPECIFICATION §5)', () => {
  it('201 with version 1 and exactly the documented representation', async () => {
    const store = await createStore(user.jwt, `Mercado ${unique()}`);
    const name = `Sopa de fideo ${unique()}`;
    const response = await putRecipe(user.jwt, {
      name,
      visibility: 'private',
      servings: 4,
      mealTypes: ['comida', 'cena'],
      durationMinutes: 25,
      difficulty: 'easy',
      cost: 'low',
      ingredients: [
        line(JITOMATE.uid, '2/4', 2, 4, KG.uid, store.uid),
        line(SAL.uid, '1', 1, 1, globalUnit('Pizca').uid),
      ],
      steps: [{ text: 'Licúa la mitad del caldo.' }, { text: 'Sirve.' }],
    });

    expect(response.status).toBe(201);
    expect(Object.keys(response.body)).toEqual(['data']);
    const recipe = response.body.data;
    expect(Object.keys(recipe).sort()).toEqual(RECIPE_KEYS);
    for (const item of recipe.ingredients)
      expect(Object.keys(item).sort()).toEqual(RECIPE_LINE_KEYS);
    expect(recipeSchema.safeParse(recipe).success).toBe(true);

    expect(recipe).toEqual({
      uid: response.uid,
      version: 1,
      updatedAt: expect.stringMatching(ISO_RE),
      deletedAt: null,
      name,
      visibility: 'private',
      servings: 4,
      mealTypes: ['comida', 'cena'],
      durationMinutes: 25,
      difficulty: 'easy',
      cost: 'low',
      ingredients: [
        {
          ingredientUid: JITOMATE.uid,
          ingredientName: 'Jitomate',
          // Stored reduced; the text is what the user typed.
          quantity: { num: 1, den: 2, text: '2/4' },
          unitUid: KG.uid,
          unitName: 'Kilogramo',
          unitNamePlural: 'Kilogramos',
          storeUid: store.uid,
          storeName: store.name,
        },
        {
          ingredientUid: SAL.uid,
          ingredientName: 'Sal',
          quantity: { num: 1, den: 1, text: '1' },
          unitUid: globalUnit('Pizca').uid,
          unitName: 'Pizca',
          unitNamePlural: 'Pizcas',
          storeUid: null,
          storeName: null,
        },
      ],
      steps: [{ text: 'Licúa la mitad del caldo.' }, { text: 'Sirve.' }],
      image: null,
      videoUrl: null,
      owner: { username: user.username },
      isOwner: true,
      isSaved: false,
      // Only copies of somebody else's recipe carry a credit (§6).
      copiedFrom: null,
      // Not shared by link (§6, "Receta compartida").
      share: null,
    });

    // GET returns the very same thing.
    const read = await getRecipe(user.jwt, response.uid);
    expect(read.status).toBe(200);
    expect(read.body).toEqual({ data: recipe });
  });

  it('defaults: private, no duration, difficulty nor cost', async () => {
    const recipe = await createRecipe(user.jwt);
    expect(recipe).toMatchObject({
      visibility: 'private',
      durationMinutes: null,
      difficulty: null,
      cost: null,
      image: null,
    });
  });

  it('keeps ingredients and steps in the exact order they were sent, repeats included', async () => {
    const custom = await createIngredient(user.jwt, `Zeta primero ${unique()}`);
    const ingredients = [
      line(custom.uid, '3', 3, 1, TAZA.uid),
      line(SAL.uid, '1', 1, 1, PIEZA.uid),
      line(ARROZ.uid, '2', 2, 1, KG.uid),
      line(JITOMATE.uid, '5', 5, 1, PIEZA.uid),
      line(SAL.uid, '4', 4, 1, TAZA.uid),
      line(globalIngredient('Aguacate').uid, '6', 6, 1, PIEZA.uid),
    ];
    const steps = ['Zeta', 'alfa', 'Ñu', '10', '9', 'alfa', 'B'].map((text) => ({ text }));
    const recipe = await createRecipe(user.jwt, { ingredients, steps });

    expect(recipe.ingredients.map((item) => item.ingredientUid)).toEqual(
      ingredients.map((item) => item.ingredientUid),
    );
    expect(recipe.ingredients.map((item) => item.quantity.text)).toEqual([
      '3',
      '1',
      '2',
      '5',
      '4',
      '6',
    ]);
    expect(recipe.ingredients[0]?.ingredientName).toBe(custom.name);
    expect(recipe.steps).toEqual(steps);

    // Reordering is a normal update and the new order is kept too.
    const reversed = await putRecipe(
      user.jwt,
      recipeData({ ingredients: [...ingredients].reverse(), steps: [...steps].reverse() }),
      { uid: recipe.uid, baseVersion: 1 },
    );
    expect(reversed.status).toBe(200);
    expect(reversed.body.data.ingredients.map((item) => item.quantity.text)).toEqual([
      '6',
      '4',
      '5',
      '2',
      '1',
      '3',
    ]);
    expect(reversed.body.data.steps).toEqual([...steps].reverse());
    expect((await getRecipe(user.jwt, recipe.uid)).body.data).toEqual(reversed.body.data);
  });

  it('a recipe with 100 ingredients and 100 steps round-trips in order', async () => {
    const ingredients = Array.from({ length: 100 }, (_, index) =>
      line(index % 2 ? SAL.uid : ARROZ.uid, String(index + 1), index + 1, 1, PIEZA.uid),
    );
    const steps = Array.from({ length: 100 }, (_, index) => ({ text: `Paso ${100 - index}` }));
    const recipe = await createRecipe(user.jwt, { ingredients, steps });
    expect(recipe.ingredients.map((item) => item.quantity.num)).toEqual(
      ingredients.map((item) => item.quantity.num),
    );
    expect(recipe.steps).toEqual(steps);
  });

  it.each([
    ['2/4', 2, 4, 1, 2],
    ['1 1/4', 5, 4, 5, 4],
    ['1.5', 3, 2, 3, 2],
    ['1,5', 3, 2, 3, 2],
    ['3', 3, 1, 3, 1],
    ['6/3', 6, 3, 2, 1],
    ['2/4', 1, 2, 1, 2], // already reduced by the client
    ['0.25', 25, 100, 1, 4],
  ])('quantity "%s" sent as %i/%i is stored as %i/%i', async (text, num, den, outNum, outDen) => {
    const recipe = await createRecipe(user.jwt, {
      ingredients: [line(ARROZ.uid, text, num, den, TAZA.uid)],
    });
    expect(recipe.ingredients[0]?.quantity).toEqual({ num: outNum, den: outDen, text });
  });

  it('mealTypes come back in catalog order without repeats, whatever order was sent', async () => {
    const recipe = await createRecipe(user.jwt, {
      mealTypes: ['botana', 'cena', 'desayuno', 'cena', 'comida', 'botana'],
    });
    expect(recipe.mealTypes).toEqual(['desayuno', 'comida', 'cena', 'botana']);
  });

  it('accepts complemento as a meal type, alone or last in catalog order', async () => {
    const alone = await createRecipe(user.jwt, { mealTypes: ['complemento'] });
    expect(alone.mealTypes).toEqual(['complemento']);
    const mixed = await createRecipe(user.jwt, { mealTypes: ['complemento', 'comida'] });
    expect(mixed.mealTypes).toEqual(['comida', 'complemento']);
  });

  it('trims the name, keeps line breaks in steps', async () => {
    const id = unique();
    const recipe = await createRecipe(user.jwt, {
      name: `   Pollo    con   arroz ${id} `,
      steps: [{ text: 'Primero esto.\nLuego aquello.\n\nAl final, sirve.' }],
    });
    expect(recipe.name).toBe(`Pollo con arroz ${id}`);
    expect(recipe.steps[0]?.text).toBe('Primero esto.\nLuego aquello.\n\nAl final, sirve.');
  });

  it('two recipes may share a name: there is no uniqueness on recipes', async () => {
    const name = `Repetida ${unique()}`;
    await createRecipe(user.jwt, { name });
    expect((await putRecipe(user.jwt, recipeData({ name }))).status).toBe(201);
  });

  it('control fields sent by the client are ignored', async () => {
    const other = await createUser('RecO');
    const response = await putRecipe(
      user.jwt,
      recipeData({
        owner: { username: other.username },
        owner_id: other.id,
        isOwner: false,
        isSaved: true,
        version: 40,
        changeSeq: 999,
        deletedAt: '2020-01-01T00:00:00.000Z',
        image: { url: 'http://evil.test/x.jpg', thumbnailUrl: 'http://evil.test/x.jpg' },
        uid: uuid(),
      }),
    );
    expect(response.status).toBe(201);
    expect(response.body.data).toMatchObject({
      uid: response.uid,
      version: 1,
      deletedAt: null,
      image: null,
      owner: { username: user.username },
      isOwner: true,
      isSaved: false,
    });
    expect(response.text).not.toContain('evil.test');
  });
});

describe('PUT /recipes/:uid — update, conflicts and idempotency (§1)', () => {
  it('matching baseVersion → 200, version + 1 and the whole content replaced', async () => {
    const created = await createRecipe(user.jwt, {
      durationMinutes: 30,
      difficulty: 'hard',
      cost: 'high',
      visibility: 'public',
    });
    const name = `Editada ${unique()}`;
    const updated = await putRecipe(
      user.jwt,
      {
        name,
        servings: 2,
        mealTypes: ['cena'],
        ingredients: [line(ARROZ.uid, '1', 1, 1, TAZA.uid)],
        steps: [{ text: 'Único paso.' }],
      },
      { uid: created.uid, baseVersion: 1 },
    );
    expect(updated.status).toBe(200);
    // PUT replaces everything: what was omitted goes back to its default.
    expect(updated.body.data).toMatchObject({
      uid: created.uid,
      version: 2,
      name,
      servings: 2,
      mealTypes: ['cena'],
      visibility: 'private',
      durationMinutes: null,
      difficulty: null,
      cost: null,
      steps: [{ text: 'Único paso.' }],
    });
    expect(updated.body.data.ingredients).toHaveLength(1);
    expect(Date.parse(updated.body.data.updatedAt)).toBeGreaterThanOrEqual(
      Date.parse(created.updatedAt),
    );
  });

  it('unknown uid with baseVersion > 0 → 404; a uid that is not a UUID → 404', async () => {
    const seq = await lastSeq(user.jwt);
    expectError(await putRecipe(user.jwt, recipeData(), { baseVersion: 2 }), 404, 'NOT_FOUND');
    expectError(await putRecipe(user.jwt, recipeData(), { uid: 'no-es-uuid' }), 404, 'NOT_FOUND');
    expectError(await getRecipe(user.jwt, 'no-es-uuid'), 404, 'NOT_FOUND');
    expectError(await getRecipe(user.jwt, uuid()), 404, 'NOT_FOUND');
    expect(await lastSeq(user.jwt)).toBe(seq);
  });

  it('stale baseVersion → 409 VERSION_CONFLICT with the full current recipe, nothing changes', async () => {
    const created = await createRecipe(user.jwt);
    const updated = await putRecipe(user.jwt, recipeData({ name: `Ganadora ${unique()}` }), {
      uid: created.uid,
      baseVersion: 1,
    });
    const seq = await lastSeq(user.jwt);

    for (const baseVersion of [0, 1, 3]) {
      const stale = await putRecipe(user.jwt, recipeData({ name: `Perdedora ${unique()}` }), {
        uid: created.uid,
        baseVersion,
      });
      const error = expectError(stale, 409, 'VERSION_CONFLICT');
      expect(error.message).toBe('Este elemento cambió en otro dispositivo.');
      expect(currentOf(stale)).toEqual(updated.body.data);
    }
    expect(await lastSeq(user.jwt)).toBe(seq);
    expect((await getRecipe(user.jwt, created.uid)).body.data).toEqual(updated.body.data);
  });

  it('same Idempotency-Key again → 200 with the current state, no new version nor sequence number', async () => {
    const data = recipeData();
    const first = await putRecipe(user.jwt, data);
    expect(first.status).toBe(201);
    const seq = await lastSeq(user.jwt);

    for (const body of [data, recipeData({ name: `Distinta ${unique()}` })]) {
      const replay = await putRecipe(user.jwt, body, { uid: first.uid, opId: first.opId });
      expect(replay.status).toBe(200);
      expect(replay.body.data).toEqual(first.body.data);
    }

    const opId = uuid();
    const edit = recipeData({ name: `v2 ${unique()}` });
    const updated = await putRecipe(user.jwt, edit, { uid: first.uid, opId, baseVersion: 1 });
    expect(updated.body.data.version).toBe(2);
    const replay = await putRecipe(user.jwt, edit, { uid: first.uid, opId, baseVersion: 1 });
    expect(replay.status).toBe(200);
    expect(replay.body.data).toEqual(updated.body.data);
    expect(await lastSeq(user.jwt)).toBe(seq + 1);
  });

  it('the same create sent five times at once makes one recipe: one 201, the rest 200', async () => {
    const uid = uuid();
    const opId = uuid();
    const data = recipeData();
    const responses = await Promise.all(
      Array.from({ length: 5 }, () => putRecipe(user.jwt, data, { uid, opId })),
    );
    const statuses = responses.map((response) => response.status).sort();
    expect(statuses).toEqual([200, 200, 200, 200, 201]);
    for (const response of responses) expect(response.body.data.version).toBe(1);
    expect((await getRecipe(user.jwt, uid)).body.data.ingredients).toHaveLength(2);
  });

  it('missing or malformed Idempotency-Key → 400; missing baseVersion → 422', async () => {
    expectError(await putRecipe(user.jwt, recipeData(), { opId: null }), 400, 'BAD_REQUEST');
    expectError(await putRecipe(user.jwt, recipeData(), { opId: 'abc' }), 400, 'BAD_REQUEST');
    const response = await call('PUT', `/recipes/${uuid()}`, {
      token: user.jwt,
      opId: uuid(),
      body: { data: recipeData() },
    });
    expectError(response, 422, 'VALIDATION_ERROR');
    expect(detailPaths(response)).toEqual(['baseVersion']);
  });
});

describe('PUT /recipes/:uid — validation (§5)', () => {
  const invalid: [string, Record<string, unknown>, string[]][] = [
    ['empty name', { name: '   ' }, ['name']],
    ['name of 121 characters', { name: 'x'.repeat(121) }, ['name']],
    ['unknown visibility', { visibility: 'friends' }, ['visibility']],
    ['servings 0', { servings: 0 }, ['servings']],
    ['servings 101', { servings: 101 }, ['servings']],
    ['servings 2.5', { servings: 2.5 }, ['servings']],
    ['servings as text', { servings: '4' }, ['servings']],
    ['no meal types', { mealTypes: [] }, ['mealTypes']],
    ['unknown meal type', { mealTypes: ['comida', 'tentempie'] }, ['mealTypes.1']],
    ['duration 0', { durationMinutes: 0 }, ['durationMinutes']],
    ['duration 1441', { durationMinutes: 1441 }, ['durationMinutes']],
    ['unknown difficulty', { difficulty: 'extreme' }, ['difficulty']],
    ['unknown cost', { cost: 'free' }, ['cost']],
    ['no ingredients', { ingredients: [] }, ['ingredients']],
    ['no steps', { steps: [] }, ['steps']],
    ['empty step', { steps: [{ text: 'Uno' }, { text: '  ' }] }, ['steps.1.text']],
    ['step of 2001 characters', { steps: [{ text: 'x'.repeat(2001) }] }, ['steps.0.text']],
    ['101 steps', { steps: Array.from({ length: 101 }, () => ({ text: 'Paso' })) }, ['steps']],
    [
      '101 ingredients',
      { ingredients: Array.from({ length: 101 }, () => line(SAL.uid, '1', 1, 1, PIEZA.uid)) },
      ['ingredients'],
    ],
    [
      'ingredientUid that is not a UUID',
      { ingredients: [line('jitomate', '1', 1, 1, PIEZA.uid)] },
      ['ingredients.0.ingredientUid'],
    ],
    [
      'unitUid missing',
      { ingredients: [{ ingredientUid: SAL.uid, quantity: { num: 1, den: 1, text: '1' } }] },
      ['ingredients.0.unitUid'],
    ],
    [
      'storeUid that is not a UUID',
      { ingredients: [line(SAL.uid, '1', 1, 1, PIEZA.uid, 'mercado')] },
      ['ingredients.0.storeUid'],
    ],
  ];

  it.each(invalid)('%s → 422 VALIDATION_ERROR', async (_label, overrides, paths) => {
    const response = await putRecipe(user.jwt, recipeData(overrides));
    expectError(response, 422, 'VALIDATION_ERROR');
    expect(detailPaths(response)).toEqual(paths);
  });

  it.each([
    ['zero', { num: 0, den: 1, text: '0' }],
    ['negative', { num: -1, den: 2, text: '-1/2' }],
    ['denominator zero', { num: 1, den: 0, text: '1/0' }],
    ['not a number', { num: 1, den: 1, text: 'un poco' }],
    ['text that reads as another fraction', { num: 1, den: 3, text: '1/2' }],
    ['decimal numerator', { num: 1.5, den: 1, text: '1.5' }],
    ['empty text', { num: 1, den: 1, text: '' }],
    ['missing', undefined],
  ])('quantity %s → 422 on ingredients.1.quantity', async (_label, quantity) => {
    const response = await putRecipe(
      user.jwt,
      recipeData({
        ingredients: [
          line(SAL.uid, '1', 1, 1, PIEZA.uid),
          { ingredientUid: ARROZ.uid, unitUid: TAZA.uid, quantity },
        ],
      }),
    );
    expectError(response, 422, 'VALIDATION_ERROR');
    const paths = detailPaths(response);
    expect(paths.length).toBeGreaterThan(0);
    for (const path of paths) expect(path).toMatch(/^ingredients\.1\.quantity(\.|$)/);
  });

  it('reports every invalid field at once, one detail per field, and writes nothing', async () => {
    const seq = await lastSeq(user.jwt);
    const uid = uuid();
    const response = await putRecipe(
      user.jwt,
      { name: '', servings: 0, mealTypes: [], ingredients: [], steps: [] },
      { uid },
    );
    expectError(response, 422, 'VALIDATION_ERROR');
    expect(detailPaths(response)).toEqual([
      'ingredients',
      'mealTypes',
      'name',
      'servings',
      'steps',
    ]);
    expect(await lastSeq(user.jwt)).toBe(seq);
    expectError(await getRecipe(user.jwt, uid), 404, 'NOT_FOUND');
  });

  it('a 422 on an existing recipe leaves it untouched', async () => {
    const created = await createRecipe(user.jwt);
    expectError(
      await putRecipe(user.jwt, recipeData({ servings: 0 }), { uid: created.uid, baseVersion: 1 }),
      422,
      'VALIDATION_ERROR',
    );
    expect((await getRecipe(user.jwt, created.uid)).body.data).toEqual(created);
  });

  it('accepts the limits: name of 120, servings 1 and 100, duration 1 and 1440, step of 2000', async () => {
    for (const overrides of [
      { name: `${unique()} `.padEnd(120, 'n') },
      { servings: 1, durationMinutes: 1 },
      { servings: 100, durationMinutes: 1440 },
      { steps: [{ text: 'p'.repeat(2000) }] },
    ]) {
      const response = await putRecipe(user.jwt, recipeData(overrides));
      expect(response.status, JSON.stringify(overrides).slice(0, 60)).toBe(201);
    }
  });
});

describe('PUT /recipes/:uid — references (§5)', () => {
  it('unknown ingredient, unit and store → 422 REFERENCE_NOT_FOUND, one detail per failing reference', async () => {
    const seq = await lastSeq(user.jwt);
    const uid = uuid();
    const response = await putRecipe(
      user.jwt,
      recipeData({
        ingredients: [
          line(SAL.uid, '1', 1, 1, PIEZA.uid),
          line(uuid(), '1', 1, 1, PIEZA.uid),
          line(SAL.uid, '1', 1, 1, uuid(), uuid()),
        ],
      }),
      { uid },
    );
    const error = expectError(response, 422, 'REFERENCE_NOT_FOUND');
    expect(detailPaths(response)).toEqual([
      'ingredients.1.ingredientUid',
      'ingredients.2.storeUid',
      'ingredients.2.unitUid',
    ]);
    expect(error.message.length).toBeGreaterThan(0);
    expect(await lastSeq(user.jwt)).toBe(seq);
    expectError(await getRecipe(user.jwt, uid), 404, 'NOT_FOUND');
  });

  it('a unit uid in the ingredient slot (and the other way round) is not a valid reference', async () => {
    const response = await putRecipe(
      user.jwt,
      recipeData({ ingredients: [line(PIEZA.uid, '1', 1, 1, SAL.uid)] }),
    );
    expectError(response, 422, 'REFERENCE_NOT_FOUND');
    expect(detailPaths(response)).toEqual(['ingredients.0.ingredientUid', 'ingredients.0.unitUid']);
  });

  it('a deleted store can no longer be referenced; null is fine', async () => {
    const store = await createStore(user.jwt, `Cerrada ${unique()}`);
    expect((await deleteStore(user.jwt, store.uid, 1)).status).toBe(204);
    const response = await putRecipe(
      user.jwt,
      recipeData({ ingredients: [line(SAL.uid, '1', 1, 1, PIEZA.uid, store.uid)] }),
    );
    expectError(response, 422, 'REFERENCE_NOT_FOUND');
    expect(detailPaths(response)).toEqual(['ingredients.0.storeUid']);

    const withNull = await putRecipe(
      user.jwt,
      recipeData({ ingredients: [line(SAL.uid, '1', 1, 1, PIEZA.uid, null)] }),
    );
    expect(withNull.status).toBe(201);
  });

  it('a store of another user is not a valid reference', async () => {
    const other = await createUser('RecS');
    const theirs = await createStore(other.jwt, `Ajena ${unique()}`);
    const response = await putRecipe(
      user.jwt,
      recipeData({ ingredients: [line(SAL.uid, '1', 1, 1, PIEZA.uid, theirs.uid)] }),
    );
    expectError(response, 422, 'REFERENCE_NOT_FOUND');
    expect(detailPaths(response)).toEqual(['ingredients.0.storeUid']);
    expect(response.text).not.toContain(theirs.name);
  });

  it('deleting a store does not change the recipes using it: same version, the line reads without store', async () => {
    const store = await createStore(user.jwt, `Efímera ${unique()}`);
    const recipe = await createRecipe(user.jwt, {
      ingredients: [
        line(SAL.uid, '1', 1, 1, PIEZA.uid, store.uid),
        line(ARROZ.uid, '2', 2, 1, TAZA.uid),
      ],
    });
    expect(recipe.ingredients[0]).toMatchObject({ storeUid: store.uid, storeName: store.name });
    const seq = await lastSeq(user.jwt);
    expect((await deleteStore(user.jwt, store.uid, 1)).status).toBe(204);
    // Only the store took a sequence number.
    expect(await lastSeq(user.jwt)).toBe(seq + 1);

    const read = (await getRecipe(user.jwt, recipe.uid)).body.data;
    expect(read.version).toBe(1);
    expect(read.updatedAt).toBe(recipe.updatedAt);
    expect(read.ingredients[0]).toMatchObject({ storeUid: null, storeName: null });
    expect(read.ingredients).toHaveLength(2);
  });

  it('renaming a custom ingredient shows in its recipes without changing their version', async () => {
    const id = unique();
    const custom = await createIngredient(user.jwt, `Chilacayote ${id}`);
    const unit = await createUnit(user.jwt, `Rebanada ${id}`, `Rebanadas ${id}`);
    const recipe = await createRecipe(user.jwt, {
      ingredients: [line(custom.uid, '2', 2, 1, unit.uid)],
    });
    expect(recipe.ingredients[0]).toMatchObject({
      ingredientName: `Chilacayote ${id}`,
      unitName: `Rebanada ${id}`,
      unitNamePlural: `Rebanadas ${id}`,
    });
    expect(
      (
        await putIngredient(
          user.jwt,
          { name: `Chilacayote tierno ${id}` },
          { uid: custom.uid, baseVersion: 1 },
        )
      ).status,
    ).toBe(200);
    const read = (await getRecipe(user.jwt, recipe.uid)).body.data;
    expect(read.version).toBe(1);
    expect(read.ingredients[0]?.ingredientName).toBe(`Chilacayote tierno ${id}`);
  });
});

describe('DELETE /recipes/:uid — soft delete (§1, §11)', () => {
  it('204 without body; then GET is 404, PUT is 409 with the full record, DELETE is 204 again', async () => {
    const created = await createRecipe(user.jwt, { visibility: 'public' });
    const seq = await lastSeq(user.jwt);

    expectError(
      await deleteResource('recipes', user.jwt, created.uid, null),
      422,
      'VALIDATION_ERROR',
    );
    const stale = await deleteResource('recipes', user.jwt, created.uid, 4);
    expectError(stale, 409, 'VERSION_CONFLICT');
    expect(currentOf(stale)).toEqual(created);
    expectError(
      await deleteResource('recipes', user.jwt, created.uid, 1, null),
      400,
      'BAD_REQUEST',
    );
    expect(await lastSeq(user.jwt)).toBe(seq);

    const removed = await deleteResource('recipes', user.jwt, created.uid, 1);
    expect(removed.status).toBe(204);
    expect(removed.text).toBe('');
    expect(await lastSeq(user.jwt)).toBe(seq + 1);

    expectError(await getRecipe(user.jwt, created.uid), 404, 'NOT_FOUND');
    for (const baseVersion of [0, 1, 2]) {
      const revive = await putRecipe(user.jwt, recipeData(), { uid: created.uid, baseVersion });
      expectError(revive, 409, 'VERSION_CONFLICT');
      const current = currentOf(revive);
      expect(Object.keys(current).sort()).toEqual(RECIPE_KEYS);
      expect(current).toMatchObject({ uid: created.uid, version: 2, name: created.name });
      expect(current.deletedAt).toMatch(ISO_RE);
      expect(current.ingredients).toHaveLength(2);
      expect((await deleteResource('recipes', user.jwt, created.uid, baseVersion)).status).toBe(
        204,
      );
    }
    // Deleting again took no sequence number.
    expect(await lastSeq(user.jwt)).toBe(seq + 1);
  });

  it('unknown uid → 404; replaying the delete → 204 without a new sequence number', async () => {
    expectError(await deleteResource('recipes', user.jwt, uuid(), 1), 404, 'NOT_FOUND');
    const created = await createRecipe(user.jwt);
    const opId = uuid();
    expect((await deleteResource('recipes', user.jwt, created.uid, 1, opId)).status).toBe(204);
    const seq = await lastSeq(user.jwt);
    expect((await deleteResource('recipes', user.jwt, created.uid, 1, opId)).status).toBe(204);
    expect(await lastSeq(user.jwt)).toBe(seq);
  });
});
