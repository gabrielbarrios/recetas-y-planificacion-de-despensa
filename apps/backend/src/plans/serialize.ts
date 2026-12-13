import type { MealTypeKey, PlanType } from '@despensa/shared';
import type { Plan, PlanFilters, PlanMeal } from '@despensa/types';
import { commonFields, type SyncedRow } from '../sync/synced-resource';

interface MealTypeRef {
  key: MealTypeKey;
  sortOrder: number;
}

export interface PlanMealRow {
  date: string;
  mealType?: MealTypeRef | null;
  recipeUid: string | null;
  recipeName: string | null;
}

/** A plan row loaded with PLAN_POPULATE. */
export interface PlanRow extends SyncedRow {
  name: string;
  planType: PlanType;
  startDate: string;
  endDate: string;
  filters?: Partial<PlanFilters> | null;
  mealTypes?: MealTypeRef[] | null;
  meals?: PlanMealRow[] | null;
}

/**
 * Everything a plan response needs, in a fixed number of queries whatever
 * the number of plans or meals. The recipe of a meal is deliberately not
 * loaded: the plan answers with its own copies (`recipeUid`, `recipeName`),
 * so nothing of a recipe the owner can no longer read can leak through here.
 */
export const PLAN_POPULATE = {
  mealTypes: { select: ['key', 'sortOrder'] },
  meals: { populate: { mealType: { select: ['key', 'sortOrder'] } } },
} as const;

/** Identity of a slot inside its plan. */
export const slotKey = (date: string, mealType: string): string => `${date}|${mealType}`;

/**
 * Public representation of a plan (docs/API_SPECIFICATION.md §7): meal types
 * in catalog order, meals by date and then by the catalog order of their
 * meal type.
 */
export function serializePlan(row: SyncedRow): Plan {
  const plan = row as PlanRow;

  const meals = (plan.meals ?? [])
    // The meal type is required and never physically deleted.
    .flatMap((meal) => (meal.mealType ? [{ ...meal, mealType: meal.mealType }] : []))
    .sort(
      (a, b) =>
        a.date.localeCompare(b.date) ||
        a.mealType.sortOrder - b.mealType.sortOrder ||
        a.mealType.key.localeCompare(b.mealType.key),
    )
    .map((meal): PlanMeal => ({
      date: meal.date,
      mealType: meal.mealType.key,
      recipeUid: meal.recipeUid ?? null,
      recipeName: meal.recipeUid ? (meal.recipeName ?? null) : null,
    }));

  return {
    ...commonFields(row),
    name: plan.name,
    planType: plan.planType,
    startDate: plan.startDate,
    endDate: plan.endDate,
    mealTypes: [...(plan.mealTypes ?? [])]
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map((mealType) => mealType.key),
    filters: {
      durationMin: plan.filters?.durationMin ?? null,
      durationMax: plan.filters?.durationMax ?? null,
      difficulties: plan.filters?.difficulties ?? [],
      costs: plan.filters?.costs ?? [],
    },
    meals,
  };
}
