import {
  CATALOG_SEED_VERSION,
  INGREDIENT_SEED,
  MEAL_TYPE_SEED,
  UNIT_SEED,
  normalizeName,
} from '@despensa/shared';
import type { Catalog } from '@despensa/types';
import { catalogSchema } from '@despensa/validation';
import { beforeAll, describe, expect, it } from 'vitest';
import { call, createUser, detailPaths, expectError, lastSeq, type TestUser } from '../support/api';

let user: TestUser;

beforeAll(async () => {
  user = await createUser('Cat');
});

const getCatalog = (token: string | null, query: Record<string, string | number> = {}) =>
  call<{ data: Catalog }>('GET', '/catalog', { token, query });

describe('GET /catalog (API_SPECIFICATION §3)', () => {
  it('returns the seeded catalog: 10 meal types, 29 units, 186 ingredients, exact shape', async () => {
    const response = await getCatalog(user.jwt);
    expect(response.status).toBe(200);
    expect(Object.keys(response.body)).toEqual(['data']);
    const catalog = response.body.data;
    expect(Object.keys(catalog).sort()).toEqual([
      'catalogVersion',
      'ingredients',
      'mealTypes',
      'units',
    ]);
    // The executable contract accepts it as is.
    expect(catalogSchema.safeParse(catalog).success).toBe(true);

    expect(catalog.mealTypes).toHaveLength(11);
    expect(catalog.units).toHaveLength(29);
    expect(catalog.ingredients).toHaveLength(186);
    expect(Number.isInteger(catalog.catalogVersion)).toBe(true);
    expect(catalog.catalogVersion).toBeGreaterThanOrEqual(CATALOG_SEED_VERSION);
  });

  it('meal types come ordered by sortOrder with exactly { key, name, sortOrder }', async () => {
    const { mealTypes } = (await getCatalog(user.jwt)).body.data;
    expect(mealTypes).toEqual(MEAL_TYPE_SEED.map((mealType) => ({ ...mealType })));
    // Added by catalog seed 2; it goes last.
    expect(mealTypes.at(-1)).toEqual({ key: 'complemento', name: 'Complemento', sortOrder: 11 });
  });

  it('units keep the catalog order, the stable uids and the factors of the seed', async () => {
    const { units } = (await getCatalog(user.jwt)).body.data;
    expect(units).toEqual(UNIT_SEED.map((unit) => ({ ...unit })));
    for (const unit of units) {
      expect(Object.keys(unit).sort()).toEqual([
        'abbreviation',
        'baseFactor',
        'dimension',
        'name',
        'namePlural',
        'uid',
      ]);
    }
  });

  it('ingredients keep the stable uids and come ordered by name ignoring case and accents', async () => {
    const { ingredients } = (await getCatalog(user.jwt)).body.data;
    for (const ingredient of ingredients)
      expect(Object.keys(ingredient).sort()).toEqual(['name', 'synonyms', 'uid']);

    const byUid = new Map(ingredients.map((ingredient) => [ingredient.uid, ingredient]));
    for (const seeded of INGREDIENT_SEED) {
      expect(byUid.get(seeded.uid), `seed ingredient ${seeded.name}`).toEqual({
        uid: seeded.uid,
        name: seeded.name,
        synonyms: [...seeded.synonyms],
      });
    }

    const names = ingredients.map((ingredient) => normalizeName(ingredient.name));
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b, 'es')));
    // Synonyms are already normalized text.
    for (const ingredient of ingredients)
      for (const synonym of ingredient.synonyms) expect(synonym).toBe(normalizeName(synonym));
  });

  it('since equal to the current version → 304 with an empty body', async () => {
    const { catalogVersion } = (await getCatalog(user.jwt)).body.data;
    const response = await getCatalog(user.jwt, { since: catalogVersion });
    expect(response.status).toBe(304);
    expect(response.text).toBe('');
  });

  it('since lower or greater than the current version → 200 with the whole catalog', async () => {
    const full = (await getCatalog(user.jwt)).body.data;
    for (const since of [0, full.catalogVersion - 1, full.catalogVersion + 1, 999_999_999]) {
      if (since < 0 || since === full.catalogVersion) continue;
      const response = await getCatalog(user.jwt, { since });
      expect(response.status, `since=${since}`).toBe(200);
      expect(response.body.data).toEqual(full);
    }
  });

  it('since that is not an integer ≥ 0 → 422 on `since`', async () => {
    for (const since of ['-1', 'abc', '1.5', '', '1e2', '0x10']) {
      const response = await getCatalog(user.jwt, { since });
      expectError(response, 422, 'VALIDATION_ERROR');
      expect(detailPaths(response), `since=${since}`).toEqual(['since']);
    }
  });

  it('GET /sync/status announces the same catalogVersion', async () => {
    const { catalogVersion } = (await getCatalog(user.jwt)).body.data;
    const status = await call<{ data: { lastSeq: number; catalogVersion: number } }>(
      'GET',
      '/sync/status',
      { token: user.jwt },
    );
    expect(status.status).toBe(200);
    expect(status.body.data.catalogVersion).toBe(catalogVersion);
  });

  it('is the same for every user and never carries custom entries', async () => {
    const other = await createUser('Cat2');
    const before = (await getCatalog(other.jwt)).body.data;
    const name = `Ingrediente raro ${Date.now()}`;
    const created = await call('PUT', `/ingredients/${crypto.randomUUID()}`, {
      token: user.jwt,
      opId: crypto.randomUUID(),
      body: { baseVersion: 0, data: { name } },
    });
    expect(created.status).toBe(201);
    expect(await lastSeq(user.jwt)).toBeGreaterThan(0);

    for (const token of [user.jwt, other.jwt]) {
      const response = await getCatalog(token);
      expect(response.body.data).toEqual(before);
      expect(response.text).not.toContain(name);
    }
  });

  it('requires a session: 401 without a token or with a bad one', async () => {
    expectError(await getCatalog(null), 401, 'UNAUTHENTICATED');
    expectError(await getCatalog('no-es-un-token'), 401, 'UNAUTHENTICATED');
    expectError(await getCatalog(null, { since: 1 }), 401, 'UNAUTHENTICATED');
  });
});
