import { describe, expect, it } from 'vitest';
import { listPlanDates } from './plan';
import {
  EMPTY_PLAN_FILTERS,
  addPlanSlot,
  canRemovePlanSlot,
  eligibleCandidates,
  generatePlan,
  hasSlotAlternative,
  mealTypesWithoutCandidates,
  missingMealTypes,
  planMealTypesOf,
  planSlots,
  removePlanSlot,
  replacePlanSlot,
  sortPlanMeals,
  type GeneratedMeal,
  type PlanCandidate,
  type RandomSource,
} from './plan-generator';

/** Repeatable random source (mulberry32). */
function seeded(seed: number): RandomSource {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

const SEEDS = Array.from({ length: 40 }, (_, index) => index + 1);

function recipe(
  uid: string,
  mealTypes: string[],
  extra: Partial<PlanCandidate> = {},
): PlanCandidate {
  return {
    uid,
    name: `Receta ${uid}`,
    mealTypes,
    servings: 4,
    durationMinutes: 30,
    difficulty: 'easy',
    cost: 'low',
    ...extra,
  };
}

const many = (prefix: string, count: number, mealTypes: string[]) =>
  Array.from({ length: count }, (_, index) => recipe(`${prefix}${index + 1}`, mealTypes));

const WEEK = listPlanDates('2026-12-07', '2026-12-13');
const used = (meals: readonly GeneratedMeal[]) => meals.flatMap((meal) => meal.recipeUid ?? []);
const of = (meals: readonly GeneratedMeal[], mealType: string) =>
  meals.filter((meal) => meal.mealType === mealType);

describe('planSlots', () => {
  it('lists day by day and, inside a day, in the order of the meal types', () => {
    expect(planSlots(['2026-12-07', '2026-12-08'], ['comida', 'cena', 'comida'])).toEqual([
      { date: '2026-12-07', mealType: 'comida' },
      { date: '2026-12-07', mealType: 'cena' },
      { date: '2026-12-08', mealType: 'comida' },
      { date: '2026-12-08', mealType: 'cena' },
    ]);
  });
});

describe('eligibleCandidates', () => {
  const candidates = [
    recipe('fast', ['cena'], { durationMinutes: 20 }),
    recipe('slow', ['cena'], { durationMinutes: 120, difficulty: 'hard', cost: 'high' }),
    recipe('unknown', ['cena'], { durationMinutes: null, difficulty: null, cost: null }),
  ];
  const uids = (list: PlanCandidate[]) => list.map((item) => item.uid);

  it('keeps everything without filters', () => {
    expect(uids(eligibleCandidates(candidates))).toEqual(['fast', 'slow', 'unknown']);
    expect(uids(eligibleCandidates(candidates, null))).toEqual(['fast', 'slow', 'unknown']);
  });

  it('filters by duration range and leaves out recipes without a duration', () => {
    const filters = { durationMin: 10, durationMax: 60, difficulties: [], costs: [] };
    expect(uids(eligibleCandidates(candidates, filters))).toEqual(['fast']);
    expect(uids(eligibleCandidates(candidates, { ...filters, durationMax: null }))).toEqual([
      'fast',
      'slow',
    ]);
  });

  it('filters by difficulty and by cost, leaving out recipes without that datum', () => {
    const none = { durationMin: null, durationMax: null, difficulties: [], costs: [] };
    expect(
      uids(eligibleCandidates(candidates, { ...none, difficulties: ['easy', 'hard'] })),
    ).toEqual(['fast', 'slow']);
    expect(uids(eligibleCandidates(candidates, { ...none, costs: ['high'] }))).toEqual(['slow']);
  });

  it('counts a recipe given twice only once', () => {
    expect(uids(eligibleCandidates([candidates[0]!, candidates[0]!]))).toEqual(['fast']);
  });
});

describe('generatePlan', () => {
  it('fills every slot with a recipe of its meal type, none repeated, when there are enough', () => {
    const candidates = [...many('c', 9, ['comida']), ...many('n', 9, ['cena'])];
    for (const seed of SEEDS) {
      const result = generatePlan({
        dates: WEEK,
        mealTypes: ['comida', 'cena'],
        candidates,
        random: seeded(seed),
      });

      expect(result.meals.map(({ date, mealType }) => ({ date, mealType }))).toEqual(
        planSlots(WEEK, ['comida', 'cena']),
      );
      expect(result.shortage).toBeNull();
      expect(result.emptyMealTypes).toEqual([]);
      expect(result.hasRepeats).toBe(false);
      expect(new Set(used(result.meals)).size).toBe(14);
      for (const meal of result.meals) {
        expect(meal.recipeUid?.startsWith(meal.mealType === 'comida' ? 'c' : 'n')).toBe(true);
      }
    }
  });

  it('is repeatable with the same random source and varies with another', () => {
    const candidates = many('c', 30, ['comida']);
    const run = (seed: number) =>
      used(
        generatePlan({ dates: WEEK, mealTypes: ['comida'], candidates, random: seeded(seed) })
          .meals,
      );

    expect(run(7)).toEqual(run(7));
    expect(new Set(SEEDS.map((seed) => run(seed).join())).size).toBeGreaterThan(30);
  });

  it('only uses the candidates it was given that pass the filters', () => {
    const candidates = [
      ...many('ok', 7, ['cena']),
      recipe('long', ['cena'], { durationMinutes: 300 }),
      recipe('untimed', ['cena'], { durationMinutes: null }),
      recipe('hard', ['cena'], { difficulty: 'hard' }),
      recipe('pricey', ['cena'], { cost: 'high' }),
      recipe('nocost', ['cena'], { cost: null }),
    ];
    for (const seed of SEEDS) {
      const result = generatePlan({
        dates: WEEK,
        mealTypes: ['cena'],
        candidates,
        filters: { durationMin: null, durationMax: 60, difficulties: ['easy'], costs: ['low'] },
        random: seeded(seed),
      });
      expect(result.shortage).toBeNull();
      expect(used(result.meals).every((uid) => uid.startsWith('ok'))).toBe(true);
    }
  });

  it('counts a recipe with several meal types once: it is not used for two of them', () => {
    // Seven recipes serve both meals; without the seven only-dinner ones the week would be short.
    const candidates = [...many('both', 7, ['comida', 'cena']), ...many('n', 7, ['cena'])];
    for (const seed of SEEDS) {
      const result = generatePlan({
        dates: WEEK,
        mealTypes: ['comida', 'cena'],
        candidates,
        random: seeded(seed),
      });
      // The only way to fill it: every shared recipe goes to "comida".
      expect(result.shortage).toBeNull();
      expect(new Set(used(result.meals)).size).toBe(14);
      expect(used(of(result.meals, 'comida')).every((uid) => uid.startsWith('both'))).toBe(true);
    }
  });

  it('says how many recipes are missing and for which meal types', () => {
    const candidates = [...many('c', 7, ['comida']), ...many('n', 4, ['cena'])];
    for (const seed of SEEDS) {
      const result = generatePlan({
        dates: WEEK,
        mealTypes: ['comida', 'cena'],
        candidates,
        random: seeded(seed),
      });

      expect(result.shortage).toEqual({
        missing: 3,
        mealTypes: [{ mealType: 'cena', slots: 7, missing: 3 }],
      });
      expect(result.hasRepeats).toBe(false);
      // Without permission to repeat, the slots it could not fill stay empty.
      expect(of(result.meals, 'cena').filter((meal) => meal.recipeUid === null)).toHaveLength(3);
      expect(new Set(used(result.meals)).size).toBe(11);
    }
  });

  it('counts the shortage of recipes shared by two meal types exactly once', () => {
    // Five recipes for fourteen slots, whatever meal they go to.
    const result = generatePlan({
      dates: WEEK,
      mealTypes: ['comida', 'cena'],
      candidates: many('both', 5, ['comida', 'cena']),
      random: seeded(3),
    });

    expect(result.shortage?.missing).toBe(9);
    expect(result.shortage?.mealTypes.reduce((total, item) => total + item.missing, 0)).toBe(9);
    expect(new Set(used(result.meals)).size).toBe(5);
  });

  it('with repetitions allowed: uses every recipe first, then spreads the repeats evenly', () => {
    const candidates = [...many('c', 7, ['comida']), ...many('n', 3, ['cena'])];
    for (const seed of SEEDS) {
      const result = generatePlan({
        dates: WEEK,
        mealTypes: ['comida', 'cena'],
        candidates,
        allowRepeats: true,
        random: seeded(seed),
      });

      expect(result.shortage).toEqual({
        missing: 4,
        mealTypes: [{ mealType: 'cena', slots: 7, missing: 4 }],
      });
      expect(result.hasRepeats).toBe(true);
      expect(result.meals.every((meal) => meal.recipeUid !== null)).toBe(true);
      // "comida" had enough: still no repeats there.
      expect(new Set(used(of(result.meals, 'comida'))).size).toBe(7);
      // Three dinners over seven days: 3 + 2 + 2.
      const counts = new Map<string, number>();
      for (const uid of used(of(result.meals, 'cena'))) counts.set(uid, (counts.get(uid) ?? 0) + 1);
      expect([...counts.values()].sort()).toEqual([2, 2, 3]);
    }
  });

  it('with repetitions allowed: the same recipe is not on consecutive days when avoidable', () => {
    for (const count of [2, 3, 4]) {
      for (const seed of SEEDS) {
        const result = generatePlan({
          dates: WEEK,
          mealTypes: ['cena'],
          candidates: many('n', count, ['cena']),
          allowRepeats: true,
          random: seeded(seed),
        });
        const dinners = used(result.meals);
        expect(dinners).toHaveLength(7);
        dinners.forEach((uid, index) => {
          if (index > 0) expect(uid, `seed ${seed}, ${count} recipes`).not.toBe(dinners[index - 1]);
        });
      }
    }
  });

  it('with a single recipe for a meal type, repeating it every day cannot be avoided', () => {
    const result = generatePlan({
      dates: WEEK,
      mealTypes: ['cena'],
      candidates: [recipe('only', ['cena'])],
      allowRepeats: true,
      random: seeded(1),
    });

    expect(used(result.meals)).toEqual(Array(7).fill('only'));
    expect(result.shortage?.missing).toBe(6);
  });

  it('leaves empty, and reports, a meal type without any recipe', () => {
    const candidates = many('c', 7, ['comida']);
    for (const allowRepeats of [false, true]) {
      const result = generatePlan({
        dates: WEEK,
        mealTypes: ['comida', 'postre'],
        candidates,
        allowRepeats,
        random: seeded(5),
      });

      expect(result.emptyMealTypes).toEqual(['postre']);
      // Nothing to repeat there: it is not a shortage the user can accept away.
      expect(result.shortage).toBeNull();
      expect(of(result.meals, 'postre').every((meal) => meal.recipeUid === null)).toBe(true);
      expect(new Set(used(of(result.meals, 'comida'))).size).toBe(7);
    }
  });

  it('a filter can leave a meal type without recipes', () => {
    const result = generatePlan({
      dates: WEEK,
      mealTypes: ['cena'],
      candidates: many('n', 9, ['cena']),
      filters: { durationMin: null, durationMax: null, difficulties: ['hard'], costs: [] },
      random: seeded(2),
    });

    expect(result.emptyMealTypes).toEqual(['cena']);
    expect(used(result.meals)).toEqual([]);
  });

  it('handles the largest plan: 31 days', () => {
    const dates = listPlanDates('2026-12-01', '2026-12-31');
    const result = generatePlan({
      dates,
      mealTypes: ['desayuno', 'comida', 'cena'],
      candidates: [...many('d', 40, ['desayuno']), ...many('x', 80, ['comida', 'cena'])],
      random: seeded(11),
    });

    expect(result.meals).toHaveLength(93);
    expect(result.shortage).toBeNull();
    expect(new Set(used(result.meals)).size).toBe(93);
  });
});

describe('replacePlanSlot', () => {
  const candidates = [...many('c', 9, ['comida']), ...many('n', 9, ['cena'])];
  const base = () =>
    generatePlan({ dates: WEEK, mealTypes: ['comida', 'cena'], candidates, random: seeded(4) })
      .meals;
  const slot = { date: '2026-12-09', mealType: 'cena' };
  const at = (meals: readonly GeneratedMeal[]) =>
    meals.find((meal) => meal.date === slot.date && meal.mealType === slot.mealType);

  it('changes only that slot, for an unused recipe of its meal type', () => {
    for (const seed of SEEDS) {
      const meals = base();
      const before = at(meals)?.recipeUid;
      const result = replacePlanSlot({ meals, slot, candidates, random: seeded(seed) });

      expect(result.changed).toBe(true);
      expect(result.repeated).toBe(false);
      expect(result.recipeUid).not.toBe(before);
      expect(result.recipeUid?.startsWith('n')).toBe(true);
      expect(at(result.meals)?.recipeUid).toBe(result.recipeUid);
      expect(new Set(used(result.meals)).size).toBe(14);
      result.meals.forEach((meal, index) => {
        if (meal.date !== slot.date || meal.mealType !== slot.mealType) {
          expect(meal).toBe(meals[index]);
        }
      });
      // The plan it was given is left as it was.
      expect(at(meals)?.recipeUid).toBe(before);
    }
  });

  it('respects the filters', () => {
    const filtered = [
      ...many('n', 7, ['cena']),
      recipe('slow', ['cena'], { durationMinutes: 200 }),
      recipe('quick', ['cena'], { durationMinutes: 10 }),
    ];
    const meals = WEEK.map((date, index) => ({
      date,
      mealType: 'cena',
      recipeUid: `n${index + 1}`,
    }));
    for (const seed of SEEDS) {
      const result = replacePlanSlot({
        meals,
        slot,
        candidates: filtered,
        filters: { durationMin: null, durationMax: 60, difficulties: [], costs: [] },
        random: seeded(seed),
      });
      expect(result.recipeUid).toBe('quick');
    }
  });

  it('fills an empty slot', () => {
    const meals = base().map((meal) =>
      meal.date === slot.date && meal.mealType === slot.mealType
        ? { ...meal, recipeUid: null }
        : meal,
    );
    const result = replacePlanSlot({ meals, slot, candidates, random: seeded(9) });

    expect(result.changed).toBe(true);
    expect(result.recipeUid?.startsWith('n')).toBe(true);
    expect(new Set(used(result.meals)).size).toBe(14);
  });

  it('repeats one from elsewhere only when every other recipe is already in the plan', () => {
    const few = many('n', 3, ['cena']);
    const meals = ['n1', 'n2', 'n3', 'n1', 'n2', 'n3', 'n1'].map((recipeUid, index) => ({
      date: WEEK[index]!,
      mealType: 'cena',
      recipeUid,
    }));
    for (const seed of SEEDS) {
      // Wednesday holds n3, between n2 and n1: whatever replaces it is next to itself or not n3.
      const result = replacePlanSlot({ meals, slot, candidates: few, random: seeded(seed) });
      expect(result.changed).toBe(true);
      expect(result.repeated).toBe(true);
      expect(['n1', 'n2']).toContain(result.recipeUid);
    }
  });

  it('when it has to repeat, prefers a recipe that is not on the days next to it', () => {
    const few = many('n', 4, ['cena']);
    const meals = ['n1', 'n2', 'n3', 'n4', 'n1', 'n2', 'n3'].map((recipeUid, index) => ({
      date: WEEK[index]!,
      mealType: 'cena',
      recipeUid,
    }));
    for (const seed of SEEDS) {
      // Wednesday (n3) sits between n2 and n4: only n1 is not a neighbour.
      const result = replacePlanSlot({ meals, slot, candidates: few, random: seeded(seed) });
      expect(result.recipeUid).toBe('n1');
    }
  });

  it('does nothing when there is no other recipe for that slot', () => {
    const meals = [{ date: slot.date, mealType: 'cena', recipeUid: 'only' }];
    const only = [recipe('only', ['cena']), recipe('lunch', ['comida'])];

    expect(hasSlotAlternative({ meals, slot, candidates: only })).toBe(false);
    const result = replacePlanSlot({ meals, slot, candidates: only, random: seeded(1) });
    expect(result).toMatchObject({ changed: false, recipeUid: 'only', repeated: false });
    expect(result.meals).toEqual(meals);

    expect(hasSlotAlternative({ meals, slot, candidates: [...only, recipe('b', ['cena'])] })).toBe(
      true,
    );
  });

  it('does nothing for a slot that is not in the plan', () => {
    const meals = base();
    const result = replacePlanSlot({
      meals,
      slot: { date: '2027-01-01', mealType: 'cena' },
      candidates,
      random: seeded(1),
    });
    expect(result.changed).toBe(false);
    expect(result.meals).toEqual(meals);
  });
});

describe('slots added and removed by hand', () => {
  const ORDER = ['desayuno', 'comida', 'cena', 'postre', 'botana'];
  const TUESDAY = '2026-12-08';
  /** Two days of lunch and dinner. */
  const twoDays = (): GeneratedMeal[] => [
    { date: '2026-12-07', mealType: 'comida', recipeUid: 'c1' },
    { date: '2026-12-07', mealType: 'cena', recipeUid: 'n1' },
    { date: TUESDAY, mealType: 'comida', recipeUid: 'c2' },
    { date: TUESDAY, mealType: 'cena', recipeUid: 'n2' },
  ];
  const lunchAndDinner = [...many('c', 2, ['comida']), ...many('n', 2, ['cena'])];

  it('sortPlanMeals: day by day and, inside a day, in catalog order', () => {
    const meals = [
      { date: TUESDAY, mealType: 'postre' },
      { date: '2026-12-07', mealType: 'cena' },
      { date: TUESDAY, mealType: 'comida' },
      { date: '2026-12-07', mealType: 'desayuno' },
    ];

    expect(sortPlanMeals(meals, ORDER)).toEqual([
      { date: '2026-12-07', mealType: 'desayuno' },
      { date: '2026-12-07', mealType: 'cena' },
      { date: TUESDAY, mealType: 'comida' },
      { date: TUESDAY, mealType: 'postre' },
    ]);
  });

  it('planMealTypesOf: the meal types some day has, in catalog order', () => {
    const meals = [...twoDays(), { date: TUESDAY, mealType: 'postre', recipeUid: null }];

    expect(planMealTypesOf(meals, ORDER)).toEqual(['comida', 'cena', 'postre']);
    expect(planMealTypesOf(meals.slice(0, 1), ORDER)).toEqual(['comida']);
  });

  it('missingMealTypes: what a day does not have, from the whole catalog', () => {
    expect(missingMealTypes(twoDays(), TUESDAY, ORDER)).toEqual(['desayuno', 'postre', 'botana']);
    // A day without meals can take any.
    expect(missingMealTypes(twoDays(), '2026-12-09', ORDER)).toEqual(ORDER);
  });

  it('addPlanSlot: a dessert on Tuesday gets a dessert recipe, in its place of the day', () => {
    const candidates = [...lunchAndDinner, recipe('p1', ['postre'])];

    const result = addPlanSlot({
      meals: twoDays(),
      slot: { date: TUESDAY, mealType: 'postre' },
      mealTypeOrder: ORDER,
      candidates,
    });

    expect(result).toMatchObject({ added: true, recipeUid: 'p1', repeated: false });
    expect(result.meals.map((meal) => `${meal.date} ${meal.mealType} ${meal.recipeUid}`)).toEqual([
      '2026-12-07 comida c1',
      '2026-12-07 cena n1',
      `${TUESDAY} comida c2`,
      `${TUESDAY} cena n2`,
      `${TUESDAY} postre p1`,
    ]);
  });

  it('addPlanSlot: avoids recipes already in the plan while there are others', () => {
    // A recipe for lunch or dessert: c1 and c2 are used, c3 is not.
    const candidates = [...many('c', 3, ['comida', 'botana']), ...many('n', 2, ['cena'])];
    for (const seed of SEEDS) {
      const result = addPlanSlot({
        meals: twoDays(),
        slot: { date: TUESDAY, mealType: 'botana' },
        mealTypeOrder: ORDER,
        candidates,
        random: seeded(seed),
      });
      expect(result.recipeUid).toBe('c3');
    }
  });

  it('addPlanSlot: repeats when every recipe of that meal type is used, and says so', () => {
    const result = addPlanSlot({
      meals: twoDays(),
      slot: { date: '2026-12-09', mealType: 'cena' },
      mealTypeOrder: ORDER,
      candidates: lunchAndDinner,
      random: seeded(3),
    });

    expect(result.added).toBe(true);
    expect(result.repeated).toBe(true);
    // Not next to itself: Tuesday's dinner (n2) is the day before.
    expect(result.recipeUid).toBe('n1');
  });

  it('addPlanSlot: respects the filters, and leaves the slot empty without any recipe', () => {
    const candidates = [...lunchAndDinner, recipe('p-hard', ['postre'], { difficulty: 'hard' })];

    const result = addPlanSlot({
      meals: twoDays(),
      slot: { date: TUESDAY, mealType: 'postre' },
      mealTypeOrder: ORDER,
      candidates,
      filters: { ...EMPTY_PLAN_FILTERS, difficulties: ['easy'] },
    });

    expect(result).toMatchObject({ added: true, recipeUid: null });
    expect(result.meals).toContainEqual({ date: TUESDAY, mealType: 'postre', recipeUid: null });
  });

  it('addPlanSlot: a slot the plan already has is left as it is', () => {
    const meals = twoDays();
    const result = addPlanSlot({
      meals,
      slot: { date: TUESDAY, mealType: 'cena' },
      mealTypeOrder: ORDER,
      candidates: lunchAndDinner,
    });

    expect(result.added).toBe(false);
    expect(result.meals).toEqual(meals);
  });

  it('removePlanSlot: takes out one slot and gives it back to undo', () => {
    const meals = twoDays();

    const result = removePlanSlot(meals, { date: TUESDAY, mealType: 'cena' });

    expect(result.removed).toEqual({ date: TUESDAY, mealType: 'cena', recipeUid: 'n2' });
    expect(result.meals).toHaveLength(3);
    expect(planMealTypesOf(result.meals, ORDER)).toEqual(['comida', 'cena']);
    // The last dinner of the plan goes: so does "cena" from its meal types.
    const again = removePlanSlot(result.meals, { date: '2026-12-07', mealType: 'cena' });
    expect(planMealTypesOf(again.meals, ORDER)).toEqual(['comida']);
  });

  it('removePlanSlot: a day may run out of meals, the plan may not', () => {
    let meals: GeneratedMeal[] = twoDays();
    meals = removePlanSlot(meals, { date: TUESDAY, mealType: 'comida' }).meals;
    meals = removePlanSlot(meals, { date: TUESDAY, mealType: 'cena' }).meals;
    meals = removePlanSlot(meals, { date: '2026-12-07', mealType: 'cena' }).meals;

    expect(meals).toEqual([{ date: '2026-12-07', mealType: 'comida', recipeUid: 'c1' }]);
    expect(canRemovePlanSlot(meals, { date: '2026-12-07', mealType: 'comida' })).toBe(false);
    const last = removePlanSlot(meals, { date: '2026-12-07', mealType: 'comida' });
    expect(last).toEqual({ meals, removed: null });
    // A slot that is not there is not removed either.
    expect(removePlanSlot(twoDays(), { date: TUESDAY, mealType: 'postre' }).removed).toBeNull();
  });

  it('replacePlanSlot works on days with different meals, keeping the rest', () => {
    const meals = [
      ...twoDays().filter((meal) => !(meal.date === TUESDAY && meal.mealType === 'comida')),
      { date: TUESDAY, mealType: 'postre', recipeUid: null },
    ];
    const result = replacePlanSlot({
      meals: sortPlanMeals(meals, ORDER),
      slot: { date: TUESDAY, mealType: 'postre' },
      candidates: [...lunchAndDinner, recipe('p1', ['postre'])],
    });

    expect(result).toMatchObject({ changed: true, recipeUid: 'p1' });
    expect(result.meals).toHaveLength(4);
  });

  it('mealTypesWithoutCandidates: the meal types nothing can fill with these filters', () => {
    const candidates = [...lunchAndDinner, recipe('p-hard', ['postre'], { difficulty: 'hard' })];

    expect(mealTypesWithoutCandidates(['comida', 'postre', 'botana'], candidates)).toEqual([
      'botana',
    ]);
    expect(
      mealTypesWithoutCandidates(['comida', 'postre'], candidates, {
        ...EMPTY_PLAN_FILTERS,
        difficulties: ['easy'],
      }),
    ).toEqual(['postre']);
  });
});
