import type { CustomIngredient, CustomUnit } from '@despensa/types';
import { customIngredientSchema, customUnitSchema } from '@despensa/validation';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  ISO_RE,
  allChanges,
  createUser,
  detailPaths,
  expectError,
  lastSeq,
  type ErrorBody,
  type TestUser,
} from '../support/api';
import { unique, uuid } from '../support/ids';
import {
  changesOf,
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
  putUnit,
  recipeData,
} from '../support/recipes';

let user: TestUser;

beforeAll(async () => {
  user = await createUser('Cus');
});

const INGREDIENT_KEYS = [
  'deletedAt',
  'mergedIntoUid',
  'name',
  'scope',
  'uid',
  'updatedAt',
  'version',
];
const UNIT_KEYS = [...INGREDIENT_KEYS, 'namePlural'].sort();

interface DuplicateDetail {
  path: string;
  message: string;
  existingUid?: string;
}

const duplicateDetails = (response: { body: unknown }) =>
  (response.body as ErrorBody).error.details as DuplicateDetail[];

describe('PUT /ingredients/:uid — custom ingredients (API_SPECIFICATION §3)', () => {
  it('creates with 201, version 1, scope custom and the exact shape', async () => {
    const name = `Flor de jamaica ${unique()}`;
    const response = await putIngredient(user.jwt, { name });
    expect(response.status).toBe(201);
    expect(Object.keys(response.body)).toEqual(['data']);
    const ingredient = response.body.data;
    expect(Object.keys(ingredient).sort()).toEqual(INGREDIENT_KEYS);
    expect(ingredient).toEqual({
      uid: response.uid,
      version: 1,
      updatedAt: expect.stringMatching(ISO_RE),
      deletedAt: null,
      name,
      scope: 'custom',
      mergedIntoUid: null,
    });
    expect(customIngredientSchema.safeParse(ingredient).success).toBe(true);
  });

  it('trims the name and collapses repeated spaces', async () => {
    const id = unique();
    const response = await putIngredient(user.jwt, { name: `   Chile    de   árbol ${id}  ` });
    expect(response.status).toBe(201);
    expect(response.body.data.name).toBe(`Chile de árbol ${id}`);
  });

  it('renames with 200 and version + 1; a replay of the same operation changes nothing', async () => {
    const created = await createIngredient(user.jwt, `Epazote seco ${unique()}`);
    const name = `Epazote fresco ${unique()}`;
    const opId = uuid();
    const renamed = await putIngredient(
      user.jwt,
      { name },
      { uid: created.uid, baseVersion: 1, opId },
    );
    expect(renamed.status).toBe(200);
    expect(renamed.body.data).toMatchObject({ uid: created.uid, version: 2, name });

    const seq = await lastSeq(user.jwt);
    const replay = await putIngredient(
      user.jwt,
      { name },
      { uid: created.uid, baseVersion: 1, opId },
    );
    expect(replay.status).toBe(200);
    expect(replay.body.data).toEqual(renamed.body.data);
    expect(await lastSeq(user.jwt)).toBe(seq);

    const stale = await putIngredient(
      user.jwt,
      { name: `Otro ${unique()}` },
      { uid: created.uid, baseVersion: 1 },
    );
    expectError(stale, 409, 'VERSION_CONFLICT');
    expect((stale.body as unknown as ErrorBody).error.details).toEqual({
      current: renamed.body.data,
    });
  });

  it('validates the name: required, 1 to 80 characters', async () => {
    const seq = await lastSeq(user.jwt);
    for (const data of [
      {},
      { name: '' },
      { name: '    ' },
      { name: 'x'.repeat(81) },
      { name: 7 },
    ]) {
      const response = await putIngredient(user.jwt, data);
      expectError(response, 422, 'VALIDATION_ERROR');
      expect(detailPaths(response), JSON.stringify(data)).toEqual(['name']);
    }
    expect(await lastSeq(user.jwt)).toBe(seq);
    // 80 characters is still valid.
    const longest = `${unique()} `.padEnd(80, 'x');
    expect((await putIngredient(user.jwt, { name: longest })).status).toBe(201);
  });

  it('requires the Idempotency-Key header', async () => {
    expectError(
      await putIngredient(user.jwt, { name: `Sin llave ${unique()}` }, { opId: null }),
      400,
      'BAD_REQUEST',
    );
  });

  describe('resolution against the global catalog', () => {
    const cases: [string, string][] = [
      ['Aguacate', 'Aguacate'],
      ['aguacate', 'Aguacate'],
      ['AGUACATE', 'Aguacate'],
      ['  aguacáte  ', 'Aguacate'],
      ['Palta', 'Aguacate'], // synonym
      ['PALTA', 'Aguacate'],
      ['ajonjoli', 'Ajonjolí'], // name without its accent
      ['Sésamo', 'Ajonjolí'], // synonym with an accent the catalog does not store
      ['tomate   ROJO', 'Jitomate'], // synonym with repeated spaces
      ['Blanquillo', 'Huevo'],
    ];

    it.each(cases)(
      '"%s" resolves to the global "%s": 200, global entry in data, meta.resolvedTo',
      async (typed, expected) => {
        const target = globalIngredient(expected);
        const seq = await lastSeq(user.jwt);
        const response = await putIngredient(user.jwt, { name: typed });

        expect(response.status).toBe(200);
        expect(Object.keys(response.body).sort()).toEqual(['data', 'meta']);
        // Exactly as GET /catalog returns it.
        expect(response.body.data).toEqual({
          uid: target.uid,
          name: target.name,
          synonyms: [...target.synonyms],
        });
        expect(response.body.meta).toEqual({ resolvedTo: 'global', globalUid: target.uid });
        // Nothing was created: no sequence number, the uid the client sent is still free.
        expect(await lastSeq(user.jwt)).toBe(seq);
        const feed = await allChanges(user.jwt);
        expect(feed.changes.map((change) => change.uid)).not.toContain(response.uid);
        expect(feed.changes.map((change) => change.uid)).not.toContain(target.uid);
      },
    );

    it('does not depend on baseVersion and repeating it gives the same answer', async () => {
      const target = globalIngredient('Cebolla');
      const uid = uuid();
      const answers = [];
      for (const baseVersion of [0, 1, 7]) {
        const response = await putIngredient(user.jwt, { name: 'cebolla' }, { uid, baseVersion });
        expect(response.status, `baseVersion ${baseVersion}`).toBe(200);
        answers.push(response.body);
      }
      expect(answers[1]).toEqual(answers[0]);
      expect(answers[2]).toEqual(answers[0]);
      expect(answers[0]?.meta).toEqual({ resolvedTo: 'global', globalUid: target.uid });
    });

    it('renaming an existing custom ingredient to a global name leaves it untouched', async () => {
      const name = `Mi tomate ${unique()}`;
      const created = await createIngredient(user.jwt, name);
      const recipe = await createRecipe(user.jwt, {
        ingredients: [line(created.uid, '1', 1, 1, globalUnit('Pieza').uid)],
      });
      const seq = await lastSeq(user.jwt);

      const response = await putIngredient(
        user.jwt,
        { name: 'Tomate' },
        { uid: created.uid, baseVersion: 1 },
      );
      expect(response.status).toBe(200);
      expect(response.body.meta).toEqual({
        resolvedTo: 'global',
        globalUid: globalIngredient('Jitomate').uid,
      });
      expect(response.body.data).toMatchObject({ name: 'Jitomate' });

      // The custom record keeps its name and version, and its recipe still works.
      expect(await lastSeq(user.jwt)).toBe(seq);
      const mine = changesOf<CustomIngredient>(
        (await allChanges(user.jwt)).changes,
        'ingredient',
      ).find((change) => change.uid === created.uid);
      expect(mine?.record).toEqual(created);
      const read = await getRecipe(user.jwt, recipe.uid);
      expect(read.body.data.ingredients[0]).toMatchObject({
        ingredientUid: created.uid,
        ingredientName: name,
      });
      // The server never deletes on its own: it is still in use.
      expectError(await deleteResource('ingredients', user.jwt, created.uid, 1), 409, 'IN_USE');
    });

    it('the uid of a global ingredient cannot be written nor deleted: 404', async () => {
      const target = globalIngredient('Arroz');
      for (const baseVersion of [0, 1]) {
        expectError(
          await putIngredient(
            user.jwt,
            { name: `Arroz mío ${unique()}` },
            { uid: target.uid, baseVersion },
          ),
          404,
          'NOT_FOUND',
        );
        expectError(
          await deleteResource('ingredients', user.jwt, target.uid, baseVersion),
          404,
          'NOT_FOUND',
        );
      }
    });
  });

  describe('own duplicates', () => {
    it('same name ignoring case, accents and spaces → 409 DUPLICATE with existingUid', async () => {
      const id = unique();
      const created = await createIngredient(user.jwt, `Achiote Molído ${id}`);
      const seq = await lastSeq(user.jwt);

      for (const name of [
        `Achiote Molído ${id}`,
        `achiote molido ${id}`,
        `ACHIOTE   MOLIDO ${id}`,
      ]) {
        const response = await putIngredient(user.jwt, { name });
        const error = expectError(response, 409, 'DUPLICATE');
        const details = duplicateDetails(response);
        expect(details).toHaveLength(1);
        expect(Object.keys(details[0] ?? {}).sort()).toEqual(['existingUid', 'message', 'path']);
        expect(details[0]).toMatchObject({ path: 'name', existingUid: created.uid });
        expect(error.message.length).toBeGreaterThan(0);
      }
      expect(await lastSeq(user.jwt)).toBe(seq);
    });

    it('renaming another one into a taken name is a DUPLICATE too; saving one with its own name is not', async () => {
      const id = unique();
      const first = await createIngredient(user.jwt, `Pápalo ${id}`);
      const second = await createIngredient(user.jwt, `Quelite ${id}`);

      const clash = await putIngredient(
        user.jwt,
        { name: `papalo ${id}` },
        { uid: second.uid, baseVersion: 1 },
      );
      expectError(clash, 409, 'DUPLICATE');
      expect(duplicateDetails(clash)[0]?.existingUid).toBe(first.uid);

      const same = await putIngredient(
        user.jwt,
        { name: `PÁPALO ${id}` },
        { uid: first.uid, baseVersion: 1 },
      );
      expect(same.status).toBe(200);
      expect(same.body.data).toMatchObject({ version: 2, name: `PÁPALO ${id}` });
    });

    it('deleting one frees its name; another user can hold the same name', async () => {
      const name = `Huauzontle ${unique()}`;
      const created = await createIngredient(user.jwt, name);
      expect((await deleteResource('ingredients', user.jwt, created.uid, 1)).status).toBe(204);
      const again = await putIngredient(user.jwt, { name });
      expect(again.status).toBe(201);

      const other = await createUser('Cus2');
      const theirs = await putIngredient(other.jwt, { name });
      expect(theirs.status).toBe(201);
      expect(theirs.body.data.uid).not.toBe(again.body.data.uid);
    });
  });
});

describe('DELETE /ingredients/:uid', () => {
  it('soft-deletes: 204, record null in the feed, 204 again with any baseVersion', async () => {
    const created = await createIngredient(user.jwt, `Borrable ${unique()}`);
    expectError(
      await deleteResource('ingredients', user.jwt, created.uid, null),
      422,
      'VALIDATION_ERROR',
    );
    expectError(
      await deleteResource('ingredients', user.jwt, created.uid, 5),
      409,
      'VERSION_CONFLICT',
    );
    const removed = await deleteResource('ingredients', user.jwt, created.uid, 1);
    expect(removed.status).toBe(204);
    expect(removed.text).toBe('');
    expect((await deleteResource('ingredients', user.jwt, created.uid, 9)).status).toBe(204);

    const change = (await allChanges(user.jwt)).changes.find((item) => item.uid === created.uid);
    expect(change).toMatchObject({ entity: 'ingredient', version: 2, record: null });
    expect(change?.deletedAt).toMatch(ISO_RE);
  });

  it('409 IN_USE while a live recipe of the owner uses it; free once the recipe is deleted', async () => {
    const created = await createIngredient(user.jwt, `En uso ${unique()}`);
    const recipe = await createRecipe(user.jwt, {
      ingredients: [
        line(globalIngredient('Sal').uid, '1', 1, 1, globalUnit('Pizca').uid),
        line(created.uid, '3', 3, 1, globalUnit('Pieza').uid),
      ],
    });
    const seq = await lastSeq(user.jwt);

    const refused = await deleteResource('ingredients', user.jwt, created.uid, 1);
    const error = expectError(refused, 409, 'IN_USE');
    expect(error.message).toMatch(/receta/i);
    expect(await lastSeq(user.jwt)).toBe(seq);

    expect((await deleteResource('recipes', user.jwt, recipe.uid, 1)).status).toBe(204);
    expect((await deleteResource('ingredients', user.jwt, created.uid, 1)).status).toBe(204);
  });

  it('free once the recipe stops using it', async () => {
    const created = await createIngredient(user.jwt, `Sustituible ${unique()}`);
    const recipe = await createRecipe(user.jwt, {
      ingredients: [line(created.uid, '1', 1, 1, globalUnit('Pieza').uid)],
    });
    expectError(await deleteResource('ingredients', user.jwt, created.uid, 1), 409, 'IN_USE');

    const edited = await putRecipe(user.jwt, recipeData(), { uid: recipe.uid, baseVersion: 1 });
    expect(edited.status).toBe(200);
    expect((await deleteResource('ingredients', user.jwt, created.uid, 1)).status).toBe(204);
  });

  it('a deleted custom ingredient can no longer be referenced by a recipe', async () => {
    const created = await createIngredient(user.jwt, `Fugaz ${unique()}`);
    expect((await deleteResource('ingredients', user.jwt, created.uid, 1)).status).toBe(204);
    const response = await putRecipe(
      user.jwt,
      recipeData({ ingredients: [line(created.uid, '1', 1, 1, globalUnit('Pieza').uid)] }),
    );
    expectError(response, 422, 'REFERENCE_NOT_FOUND');
    expect(detailPaths(response)).toEqual(['ingredients.0.ingredientUid']);
  });
});

describe('PUT /units/:uid — custom units (API_SPECIFICATION §3)', () => {
  it('creates with name and plural; exact shape', async () => {
    const id = unique();
    const response = await putUnit(user.jwt, {
      name: `Charola ${id}`,
      namePlural: `Charolas ${id}`,
    });
    expect(response.status).toBe(201);
    const unit = response.body.data;
    expect(Object.keys(unit).sort()).toEqual(UNIT_KEYS);
    expect(unit).toEqual({
      uid: response.uid,
      version: 1,
      updatedAt: expect.stringMatching(ISO_RE),
      deletedAt: null,
      name: `Charola ${id}`,
      namePlural: `Charolas ${id}`,
      scope: 'custom',
      mergedIntoUid: null,
    });
    expect(customUnitSchema.safeParse(unit).success).toBe(true);
  });

  it('an empty or missing plural is stored as null', async () => {
    for (const data of [
      { name: `Puño ${unique()}` },
      { name: `Puño ${unique()}`, namePlural: '' },
      { name: `Puño ${unique()}`, namePlural: '   ' },
      { name: `Puño ${unique()}`, namePlural: null },
    ]) {
      const response = await putUnit(user.jwt, data);
      expect(response.status, JSON.stringify(data)).toBe(201);
      expect(response.body.data.namePlural).toBeNull();
    }
  });

  it('validates name (1 to 40) and plural (max 40)', async () => {
    for (const [data, path] of [
      [{}, 'name'],
      [{ name: '' }, 'name'],
      [{ name: 'x'.repeat(41) }, 'name'],
      [{ name: `Ok ${unique()}`, namePlural: 'x'.repeat(41) }, 'namePlural'],
    ] as const) {
      const response = await putUnit(user.jwt, data);
      expectError(response, 422, 'VALIDATION_ERROR');
      expect(detailPaths(response), JSON.stringify(data)).toEqual([path]);
    }
    expect((await putUnit(user.jwt, { name: `${unique()} `.padEnd(40, 'x') })).status).toBe(201);
  });

  const cases: [string, string][] = [
    ['Kilogramo', 'Kilogramo'], // name
    ['kilogramos', 'Kilogramo'], // plural
    ['KG', 'Kilogramo'], // abbreviation
    ['  kilógramo ', 'Kilogramo'],
    ['CDTA', 'Cucharadita'],
    ['tazas', 'Taza'],
    ['Medias  Tazas', 'Media taza'],
    ['pza', 'Pieza'],
  ];

  it.each(cases)('"%s" resolves to the global unit "%s"', async (typed, expected) => {
    const target = globalUnit(expected);
    const seq = await lastSeq(user.jwt);
    const response = await putUnit(user.jwt, { name: typed, namePlural: 'Lo que sea' });
    expect(response.status).toBe(200);
    expect(response.body.data).toEqual({ ...target });
    expect(response.body.meta).toEqual({ resolvedTo: 'global', globalUid: target.uid });
    expect(await lastSeq(user.jwt)).toBe(seq);
  });

  it('own duplicate is compared by name only: 409 DUPLICATE with existingUid', async () => {
    const id = unique();
    const created = await createUnit(user.jwt, `Manojo ${id}`, `Manojos ${id}`);

    const clash = await putUnit(user.jwt, { name: `MANOJO ${id}` });
    expectError(clash, 409, 'DUPLICATE');
    expect(duplicateDetails(clash)).toHaveLength(1);
    expect(duplicateDetails(clash)[0]).toMatchObject({ path: 'name', existingUid: created.uid });

    // The plural of another unit is not a duplicate.
    const plural = await putUnit(user.jwt, { name: `Manojos ${id}` });
    expect(plural.status).toBe(201);
    const samePlural = await putUnit(user.jwt, {
      name: `Atado ${id}`,
      namePlural: `Manojos ${id}`,
    });
    expect(samePlural.status).toBe(201);
  });

  it('the uid of a global unit cannot be written nor deleted: 404', async () => {
    const target = globalUnit('Taza');
    expectError(
      await putUnit(user.jwt, { name: `Tazota ${unique()}` }, { uid: target.uid, baseVersion: 1 }),
      404,
      'NOT_FOUND',
    );
    expectError(await deleteResource('units', user.jwt, target.uid, 1), 404, 'NOT_FOUND');
  });

  it('409 IN_USE on delete while a live recipe uses it; renaming shows in the recipe without a new version', async () => {
    const id = unique();
    const unit = await createUnit(user.jwt, `Cazuela ${id}`, `Cazuelas ${id}`);
    const recipe = await createRecipe(user.jwt, {
      ingredients: [line(globalIngredient('Arroz').uid, '2', 2, 1, unit.uid)],
    });
    expect(recipe.ingredients[0]).toMatchObject({
      unitUid: unit.uid,
      unitName: `Cazuela ${id}`,
      unitNamePlural: `Cazuelas ${id}`,
    });
    expectError(await deleteResource('units', user.jwt, unit.uid, 1), 409, 'IN_USE');

    const renamed = await putUnit(
      user.jwt,
      { name: `Olla ${id}` },
      { uid: unit.uid, baseVersion: 1 },
    );
    expect(renamed.status).toBe(200);
    const read = (await getRecipe(user.jwt, recipe.uid)).body.data;
    expect(read.version).toBe(1);
    expect(read.ingredients[0]).toMatchObject({ unitName: `Olla ${id}`, unitNamePlural: null });

    expect((await deleteResource('recipes', user.jwt, recipe.uid, 1)).status).toBe(204);
    expect((await deleteResource('units', user.jwt, unit.uid, 2)).status).toBe(204);
    const change = changesOf<CustomUnit>((await allChanges(user.jwt)).changes, 'unit').find(
      (item) => item.uid === unit.uid,
    );
    expect(change).toMatchObject({ version: 3, record: null });
  });
});

describe('custom entries of another user (permission matrix §11)', () => {
  let other: TestUser;
  let ingredient: CustomIngredient;
  let unit: CustomUnit;

  beforeAll(async () => {
    other = await createUser('Cus3');
    ingredient = await createIngredient(user.jwt, `Privado ${unique()}`);
    unit = await createUnit(user.jwt, `Privada ${unique()}`);
  });

  it('writing or deleting them answers 404 with every baseVersion, like a uid that does not exist', async () => {
    const missing = await putIngredient(
      other.jwt,
      { name: `Sonda ${unique()}` },
      { baseVersion: 3 },
    );
    expectError(missing, 404, 'NOT_FOUND');
    for (const baseVersion of [0, 1, 2]) {
      const asIngredient = await putIngredient(
        other.jwt,
        { name: `Robo ${unique()}` },
        { uid: ingredient.uid, baseVersion },
      );
      expectError(asIngredient, 404, 'NOT_FOUND');
      expect(asIngredient.body).toEqual(missing.body);
      expectError(
        await putUnit(other.jwt, { name: `Robo ${unique()}` }, { uid: unit.uid, baseVersion }),
        404,
        'NOT_FOUND',
      );
      expectError(
        await deleteResource('ingredients', other.jwt, ingredient.uid, baseVersion),
        404,
        'NOT_FOUND',
      );
      expectError(
        await deleteResource('units', other.jwt, unit.uid, baseVersion),
        404,
        'NOT_FOUND',
      );
    }
  });

  it('the owner check goes before the global resolution: a foreign uid with a global name is 404', async () => {
    expectError(
      await putIngredient(other.jwt, { name: 'Jitomate' }, { uid: ingredient.uid }),
      404,
      'NOT_FOUND',
    );
    expectError(await putUnit(other.jwt, { name: 'kg' }, { uid: unit.uid }), 404, 'NOT_FOUND');
  });

  it('they never show in the other user feed and cannot be used in their recipes', async () => {
    const feed = await allChanges(other.jwt);
    expect(JSON.stringify(feed.changes)).not.toContain(ingredient.uid);
    expect(JSON.stringify(feed.changes)).not.toContain(unit.uid);

    const response = await putRecipe(
      other.jwt,
      recipeData({ ingredients: [line(ingredient.uid, '1', 1, 1, unit.uid)] }),
    );
    expectError(response, 422, 'REFERENCE_NOT_FOUND');
    expect(detailPaths(response)).toEqual(['ingredients.0.ingredientUid', 'ingredients.0.unitUid']);
    expect(response.text).not.toContain(ingredient.name);
  });

  it('are untouched after all of that', async () => {
    const mine = (await allChanges(user.jwt)).changes;
    expect(
      changesOf<CustomIngredient>(mine, 'ingredient').find((c) => c.uid === ingredient.uid)?.record,
    ).toEqual(ingredient);
    expect(changesOf<CustomUnit>(mine, 'unit').find((c) => c.uid === unit.uid)?.record).toEqual(
      unit,
    );
  });
});
