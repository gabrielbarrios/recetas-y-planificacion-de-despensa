import type { PlanInput } from '@despensa/types';
import { draft, type TestWorkspace } from '@/test/harness';

export const NO_FILTERS = { durationMin: null, durationMax: null, difficulties: [], costs: [] };

/** A recipe of the tester with the given meal types. */
export function addRecipe(ws: TestWorkspace, name: string, mealTypes: string[] = ['cena']) {
  return ws.recipes.save(draft({ name, mealTypes: mealTypes as never }));
}

/** A one-day plan of dinners, unless overridden. */
export function planInput(overrides: Partial<PlanInput> = {}): PlanInput {
  const startDate = overrides.startDate ?? '2026-12-07';
  return {
    name: 'Plan de prueba',
    planType: 'day',
    startDate,
    endDate: startDate,
    mealTypes: ['cena'],
    filters: NO_FILTERS,
    meals: [{ date: startDate, mealType: 'cena', recipeUid: null }],
    ...overrides,
  };
}
