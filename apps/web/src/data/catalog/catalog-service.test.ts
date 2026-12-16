import {
  CATALOG_SEED_VERSION,
  INGREDIENT_SEED,
  MEAL_TYPE_SEED,
  META_KEYS,
  UNIT_SEED,
  type MetaRow,
} from '@despensa/shared';
import type { Catalog } from '@despensa/types';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestWorkspace, type TestWorkspace } from '@/test/harness';
import type { LocalIngredient, LocalMealType, LocalUnit } from '../local/records';

const DAY = 24 * 60 * 60 * 1000;

function nextCatalog(): Catalog {
  return {
    catalogVersion: CATALOG_SEED_VERSION + 1,
    mealTypes: MEAL_TYPE_SEED.filter((item) => item.key !== 'recena'),
    units: UNIT_SEED.map((unit) => (unit.name === 'Taza' ? { ...unit, abbreviation: 'tz' } : unit)),
    ingredients: [
      ...INGREDIENT_SEED.filter((item) => item.name !== 'Mostaza').map((item) => ({
        ...item,
        synonyms: [...item.synonyms],
      })),
      { uid: '11111111-1111-4111-8111-111111111111', name: 'Xoconostle', synonyms: ['tuna agria'] },
    ],
  };
}

describe('CatalogService', () => {
  let ws: TestWorkspace;
  let now: Date;

  const meta = async <T>(key: string) => (await ws.store.get<MetaRow<T>>('meta', key))?.value;

  beforeEach(() => {
    now = new Date('2026-12-08T12:00:00.000Z');
    ws = createTestWorkspace({ now: () => now });
  });

  afterEach(async () => {
    await ws.store.destroy();
  });

  it('seeds meal types, units and ingredients the first time and never again', async () => {
    expect(await ws.catalog.seed()).toBe(true);

    expect(await ws.store.count('mealTypes')).toBe(MEAL_TYPE_SEED.length);
    expect(await ws.store.count('units')).toBe(UNIT_SEED.length);
    expect(await ws.store.count('ingredients')).toBe(INGREDIENT_SEED.length);
    expect(await meta(META_KEYS.catalogVersion)).toBe(CATALOG_SEED_VERSION);
    const mealTypes = await ws.store.query<LocalMealType>('mealTypes', { orderBy: 'sortOrder' });
    expect(mealTypes[0]).toEqual({
      uid: 'desayuno',
      key: 'desayuno',
      name: 'Desayuno',
      sortOrder: 1,
    });

    // A later start does not put back what a refresh removed.
    await ws.store.delete('mealTypes', 'desayuno');
    expect(await ws.catalog.seed()).toBe(false);
    expect(await ws.store.get('mealTypes', 'desayuno')).toBeUndefined();
    expect(ws.server.calls).toHaveLength(0);
  });

  it('an older catalog on the device is upgraded to the one the app brings', async () => {
    await ws.catalog.seed();
    // A device seeded before "Complemento" existed.
    await ws.store.delete('mealTypes', 'complemento');
    await ws.store.put<MetaRow<number>>('meta', {
      key: META_KEYS.catalogVersion,
      value: CATALOG_SEED_VERSION - 1,
    });

    expect(await ws.catalog.seed()).toBe(true);

    const keys = (await ws.store.query<LocalMealType>('mealTypes', { orderBy: 'sortOrder' })).map(
      (row) => row.uid,
    );
    expect(keys).toEqual(MEAL_TYPE_SEED.map((item) => item.key));
    expect(keys.at(-1)).toBe('complemento');
    expect(await meta<number>(META_KEYS.catalogVersion)).toBe(CATALOG_SEED_VERSION);
    // A newer catalog from the server is not downgraded.
    await ws.store.put<MetaRow<number>>('meta', {
      key: META_KEYS.catalogVersion,
      value: CATALOG_SEED_VERSION + 1,
    });
    expect(await ws.catalog.seed()).toBe(false);
  });

  it('a seeded catalog was never fetched, so the first refresh asks the server', async () => {
    await ws.catalog.seed();

    expect(await ws.catalog.isStale()).toBe(true);
    expect(await ws.catalog.refresh()).toBe('not-modified');

    const [call] = ws.server.callsTo('GET', '/catalog');
    expect(call?.query.get('since')).toBe(String(CATALOG_SEED_VERSION));
    expect(await meta(META_KEYS.catalogFetchedAt)).toBe(now.toISOString());
  });

  it('does not ask again until 15 days have passed, unless forced', async () => {
    await ws.catalog.seed();
    await ws.catalog.refresh();

    now = new Date(now.getTime() + 14 * DAY);
    expect(await ws.catalog.refresh()).toBe('fresh');
    expect(ws.server.callsTo('GET', '/catalog')).toHaveLength(1);

    expect(await ws.catalog.refresh({ force: true })).toBe('not-modified');
    expect(ws.server.callsTo('GET', '/catalog')).toHaveLength(2);

    now = new Date(now.getTime() + 15 * DAY);
    expect(await ws.catalog.refresh()).toBe('not-modified');
    expect(ws.server.callsTo('GET', '/catalog')).toHaveLength(3);
  });

  it('replaces the global rows and leaves the custom ones alone', async () => {
    await ws.catalog.seed();
    const saved = await ws.recipes.save({
      name: 'Prueba',
      visibility: 'private',
      servings: 2,
      mealTypes: ['cena'],
      durationMinutes: null,
      difficulty: null,
      cost: null,
      ingredients: [
        {
          ingredient: { name: 'Chile de mi huerto' },
          quantity: { num: 1, den: 1, text: '1' },
          unit: { name: 'Manojito' },
          store: null,
        },
      ],
      steps: [{ text: 'Mezcla.' }],
    });
    const custom = saved.ingredients[0];
    ws.server.setCatalog(nextCatalog());

    expect(await ws.catalog.refresh({ force: true })).toBe('updated');

    expect(await meta(META_KEYS.catalogVersion)).toBe(CATALOG_SEED_VERSION + 1);
    const ingredients = await ws.store.query<LocalIngredient>('ingredients');
    expect(ingredients.find((item) => item.name === 'Mostaza')).toBeUndefined();
    expect(ingredients.find((item) => item.name === 'Xoconostle')).toMatchObject({
      scope: 'global',
      synonyms: ['tuna agria'],
    });
    expect(await ws.store.get('mealTypes', 'recena')).toBeUndefined();
    const units = await ws.store.query<LocalUnit>('units');
    expect(units.find((unit) => unit.name === 'Taza')?.abbreviation).toBe('tz');

    // The user's own entries and their queued creation are untouched.
    expect(
      await ws.store.get<LocalIngredient>('ingredients', custom?.ingredientUid ?? ''),
    ).toMatchObject({
      name: 'Chile de mi huerto',
      scope: 'custom',
      syncState: 'pending',
    });
    expect(await ws.store.get<LocalUnit>('units', custom?.unitUid ?? '')).toMatchObject({
      name: 'Manojito',
      scope: 'custom',
    });
    expect((await ws.outbox()).map((op) => op.entity)).toEqual(['ingredient', 'unit', 'recipe']);
  });

  it('keeps the local catalog when the server cannot be reached', async () => {
    await ws.catalog.seed();
    ws.server.intercept(() => {
      throw new TypeError('Failed to fetch');
    });

    expect(await ws.catalog.refreshQuietly({ force: true })).toBeNull();

    expect(await ws.store.count('ingredients')).toBe(INGREDIENT_SEED.length);
    expect(await meta(META_KEYS.catalogFetchedAt)).toBeUndefined();
    expect(await ws.catalog.isStale()).toBe(true);
  });
});
