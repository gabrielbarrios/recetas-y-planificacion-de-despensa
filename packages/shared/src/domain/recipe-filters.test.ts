import { describe, expect, it } from 'vitest';
import {
  DAILY_RECIPES_COUNT,
  EMPTY_RECIPE_FILTERS,
  countActiveFilters,
  filterRecipes,
  hasActiveFilters,
  localDateKey,
  pickRandom,
  resolveDailySelection,
  toPublicRecipesQuery,
  type FilterableRecipe,
  type RecipeFilters,
} from './recipe-filters';

const recipe = (name: string, extra: Partial<FilterableRecipe> = {}): FilterableRecipe => ({
  name,
  mealTypes: ['comida'],
  servings: 4,
  durationMinutes: 30,
  difficulty: 'easy',
  cost: 'low',
  ...extra,
});

const RECIPES = [
  recipe('Sopa de fideo', { mealTypes: ['comida', 'cena'], durationMinutes: 25 }),
  recipe('Atún a la mexicana', { servings: 2, durationMinutes: 15, cost: 'medium' }),
  recipe('Mole de olla', { servings: 8, durationMinutes: 120, difficulty: 'hard', cost: 'high' }),
  recipe('Licuado de plátano', {
    mealTypes: ['desayuno'],
    servings: 1,
    durationMinutes: null,
    difficulty: null,
    cost: null,
  }),
];

const names = (filters: Partial<RecipeFilters>) =>
  filterRecipes(RECIPES, { ...EMPTY_RECIPE_FILTERS, ...filters }).map((item) => item.name);

describe('filterRecipes', () => {
  it('returns everything without filters', () => {
    expect(names({})).toHaveLength(4);
    expect(hasActiveFilters(EMPTY_RECIPE_FILTERS)).toBe(false);
    expect(hasActiveFilters({ ...EMPTY_RECIPE_FILTERS, name: '   ' })).toBe(false);
  });

  it('matches the name ignoring accents and case', () => {
    expect(names({ name: 'ATUN' })).toEqual(['Atún a la mexicana']);
    expect(names({ name: 'platano' })).toEqual(['Licuado de plátano']);
    expect(names({ name: ' de ' })).toEqual([
      'Sopa de fideo',
      'Mole de olla',
      'Licuado de plátano',
    ]);
  });

  it('matches any of the chosen meal types', () => {
    expect(names({ mealTypes: ['cena'] })).toEqual(['Sopa de fideo']);
    expect(names({ mealTypes: ['cena', 'desayuno'] })).toEqual([
      'Sopa de fideo',
      'Licuado de plátano',
    ]);
  });

  it('filters by servings range, inclusive', () => {
    expect(names({ servingsMin: 4 })).toEqual(['Sopa de fideo', 'Mole de olla']);
    expect(names({ servingsMax: 2 })).toEqual(['Atún a la mexicana', 'Licuado de plátano']);
    expect(names({ servingsMin: 2, servingsMax: 4 })).toEqual([
      'Sopa de fideo',
      'Atún a la mexicana',
    ]);
  });

  it('filters by duration range and leaves out recipes without duration', () => {
    expect(names({ durationMax: 30 })).toEqual(['Sopa de fideo', 'Atún a la mexicana']);
    expect(names({ durationMin: 60 })).toEqual(['Mole de olla']);
    expect(names({ durationMin: 15, durationMax: 15 })).toEqual(['Atún a la mexicana']);
  });

  it('filters by difficulty and cost, leaving out recipes without that data', () => {
    expect(names({ difficulties: ['hard'] })).toEqual(['Mole de olla']);
    expect(names({ difficulties: ['easy', 'hard'] })).toHaveLength(3);
    expect(names({ costs: ['medium', 'high'] })).toEqual(['Atún a la mexicana', 'Mole de olla']);
  });

  it('combines every criterion with AND', () => {
    expect(names({ name: 'o', mealTypes: ['comida'], durationMax: 30, costs: ['low'] })).toEqual([
      'Sopa de fideo',
    ]);
    expect(names({ name: 'sopa', difficulties: ['hard'] })).toEqual([]);
  });

  it('counts each criterion in use once', () => {
    expect(countActiveFilters(EMPTY_RECIPE_FILTERS)).toBe(0);
    expect(
      countActiveFilters({
        ...EMPTY_RECIPE_FILTERS,
        name: 'a',
        servingsMin: 1,
        servingsMax: 4,
        costs: ['low', 'high'],
      }),
    ).toBe(3);
  });
});

describe('toPublicRecipesQuery', () => {
  const options = { page: 1, pageSize: 18, seed: '2026-12-10' };
  const sent = (filters: RecipeFilters, extra = options) =>
    Object.fromEntries(
      Object.entries(toPublicRecipesQuery(filters, extra)).filter(
        ([, value]) => value !== undefined,
      ),
    );

  it('without filters: only the seed and the page travel', () => {
    expect(sent(EMPTY_RECIPE_FILTERS)).toEqual({ seed: '2026-12-10', page: 1, pageSize: 18 });
    expect(sent({ ...EMPTY_RECIPE_FILTERS, name: '   ' })).toEqual({
      seed: '2026-12-10',
      page: 1,
      pageSize: 18,
    });
  });

  it('maps every criterion to its parameter and drops the seed', () => {
    expect(
      sent(
        {
          name: '  mole   de olla ',
          mealTypes: ['comida', 'cena'],
          servingsMin: 2,
          servingsMax: 6,
          durationMin: 10,
          durationMax: 90,
          difficulties: ['easy', 'hard'],
          costs: ['low'],
        },
        { ...options, page: 3 },
      ),
    ).toEqual({
      q: 'mole de olla',
      mealTypes: 'comida,cena',
      servingsMin: 2,
      servingsMax: 6,
      durationMin: 10,
      durationMax: 90,
      difficulty: 'easy,hard',
      cost: 'low',
      page: 3,
      pageSize: 18,
    });
  });

  it('a single criterion is enough to drop the seed', () => {
    expect(sent({ ...EMPTY_RECIPE_FILTERS, costs: ['high'] })).toEqual({
      cost: 'high',
      page: 1,
      pageSize: 18,
    });
    expect(sent({ ...EMPTY_RECIPE_FILTERS, name: '¿?' }).seed).toBeUndefined();
  });
});

describe('daily selection', () => {
  /** Deterministic generator (mulberry32). */
  const seeded = (seed: number) => () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const uids = Array.from({ length: 40 }, (_, index) => `recipe-${index}`);

  it('uses the calendar day of the device, not UTC', () => {
    // Local constructors: the key must follow the local calendar whatever the time zone.
    expect(localDateKey(new Date(2026, 11, 8, 0, 0, 1))).toBe('2026-12-08');
    expect(localDateKey(new Date(2026, 11, 8, 23, 59, 59))).toBe('2026-12-08');
    expect(localDateKey(new Date(2027, 0, 1, 0, 0, 0))).toBe('2027-01-01');
  });

  it('picks six different recipes', () => {
    const picked = pickRandom(uids, DAILY_RECIPES_COUNT, seeded(7));
    expect(picked).toHaveLength(6);
    expect(new Set(picked).size).toBe(6);
    for (const uid of picked) expect(uids).toContain(uid);
  });

  it('returns all of them when there are fewer than asked for', () => {
    expect(pickRandom(['a', 'b'], 6, seeded(1)).sort()).toEqual(['a', 'b']);
    expect(pickRandom([], 6)).toEqual([]);
  });

  it('never fails on a generator that returns 1', () => {
    expect(pickRandom(['a', 'b', 'c'], 2, () => 1)).toHaveLength(2);
  });

  it('keeps the stored selection during the same day, whatever the generator says', () => {
    const morning = new Date(2026, 11, 8, 7, 0);
    const first = resolveDailySelection(null, uids, morning, seeded(1));
    expect(first.changed).toBe(true);
    expect(first.selection.date).toBe('2026-12-08');

    const night = new Date(2026, 11, 8, 23, 30);
    const again = resolveDailySelection(first.selection, uids, night, seeded(999));
    expect(again.changed).toBe(false);
    expect(again.selection.uids).toEqual(first.selection.uids);
  });

  it('keeps it when recipes are added during the day', () => {
    const first = resolveDailySelection(null, uids, new Date(2026, 11, 8, 7, 0), seeded(1));
    const more = [...uids, 'recipe-new-1', 'recipe-new-2'];
    const again = resolveDailySelection(first.selection, more, new Date(2026, 11, 8, 9, 0));
    expect(again.changed).toBe(false);
    expect(again.selection.uids).toEqual(first.selection.uids);
  });

  it('picks again once the local day changes', () => {
    const first = resolveDailySelection(null, uids, new Date(2026, 11, 8, 23, 59), seeded(1));
    const next = resolveDailySelection(
      first.selection,
      uids,
      new Date(2026, 11, 9, 0, 0, 1),
      seeded(2),
    );
    expect(next.changed).toBe(true);
    expect(next.selection.date).toBe('2026-12-09');
    expect(next.selection.uids).not.toEqual(first.selection.uids);
  });

  it('replaces only the recipes of today that no longer exist', () => {
    const now = new Date(2026, 11, 8, 10, 0);
    const all = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
    const stored = { date: localDateKey(now), uids: ['a', 'b', 'c', 'd', 'e', 'f'] };

    const { selection, changed } = resolveDailySelection(
      stored,
      all.filter((uid) => uid !== 'b'),
      now,
      () => 0,
    );

    expect(changed).toBe(true);
    expect(selection.uids).toEqual(['a', 'c', 'd', 'e', 'f', 'g']);
  });
});
