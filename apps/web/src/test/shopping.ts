import { describeShoppingItem } from '@despensa/shared';
import type { PlanInput } from '@despensa/types';
import type { LocalShoppingItem } from '@/data/local/records';
import { draft, line, type TestWorkspace } from './harness';

export const NO_FILTERS = { durationMin: null, durationMax: null, difficulties: [], costs: [] };

type Lines = Parameters<typeof line>[];

/** A recipe of the tester with the given ingredient lines: `['Leche', '1', 'Taza', 'Súper']`. */
export function addRecipeWith(
  ws: TestWorkspace,
  name: string,
  lines: Lines,
  mealTypes: string[] = ['comida', 'cena'],
) {
  return ws.recipes.save(
    draft({
      name,
      mealTypes: mealTypes as never,
      ingredients: lines.map((args) => line(...args)),
    }),
  );
}

/** A one-day plan (7 dic 2026) with lunch and dinner. */
export function lunchAndDinner(
  lunchUid: string | null,
  dinnerUid: string | null,
  overrides: Partial<PlanInput> = {},
): PlanInput {
  return {
    name: 'Lunes en casa',
    planType: 'day',
    startDate: '2026-12-07',
    endDate: '2026-12-07',
    mealTypes: ['comida', 'cena'],
    filters: NO_FILTERS,
    meals: [
      { date: '2026-12-07', mealType: 'comida', recipeUid: lunchUid },
      { date: '2026-12-07', mealType: 'cena', recipeUid: dinnerUid },
    ],
    ...overrides,
  };
}

/** The products of the list of a plan as stored on the device, in list order. */
export async function listItems(ws: TestWorkspace, planUid: string): Promise<LocalShoppingItem[]> {
  return (await ws.shoppingLists.forPlan(planUid))?.items ?? [];
}

/** "740 ml de leche" for each product. */
export function readItems(items: readonly LocalShoppingItem[]): string[] {
  return items.map((item) => describeShoppingItem(item).full);
}

/** The product whose name reads `text` ("740 ml de leche"). */
export function itemNamed(items: readonly LocalShoppingItem[], text: string): LocalShoppingItem {
  const found = items.find((item) => describeShoppingItem(item).full === text);
  if (!found) throw new Error(`No "${text}" in: ${readItems(items).join(', ')}`);
  return found;
}
