import type { Plan } from '@despensa/types';
import { call, type ApiResponse } from './api';
import { unique, uuid } from './ids';

// ---------------------------------------------------------------------------
// Pantry plans (API_SPECIFICATION §7)
// ---------------------------------------------------------------------------

export const PLAN_KEYS = [
  'deletedAt',
  'endDate',
  'filters',
  'mealTypes',
  'meals',
  'name',
  'planType',
  'startDate',
  'uid',
  'updatedAt',
  'version',
];

export const PLAN_MEAL_KEYS = ['date', 'mealType', 'recipeName', 'recipeUid', 'seq'];

export interface PlanWriteOptions {
  uid?: string;
  opId?: string | null;
  baseVersion?: number;
}

export type PlanResponse = ApiResponse<{ data: Plan }> & { uid: string; opId: string };

/** PUT /pantry-plans/:uid with fresh ids unless given. `data` is sent verbatim. */
export async function putPlan(
  token: string | null,
  data: unknown,
  options: PlanWriteOptions = {},
): Promise<PlanResponse> {
  const uid = options.uid ?? uuid();
  const opId = options.opId === undefined ? uuid() : options.opId;
  const response = await call<{ data: Plan }>('PUT', `/pantry-plans/${uid}`, {
    token,
    ...(opId ? { opId } : {}),
    body: { baseVersion: options.baseVersion ?? 0, data },
  });
  return { ...response, uid, opId: opId ?? '' };
}

export const deletePlan = (
  token: string | null,
  uid: string,
  baseVersion: number | null,
  opId: string | null = uuid(),
) =>
  call('DELETE', `/pantry-plans/${uid}`, {
    token,
    ...(opId ? { opId } : {}),
    ...(baseVersion === null ? {} : { query: { baseVersion } }),
  });

/** One slot as the client sends it; `seq` is left out (it defaults to 0) unless given. */
export const meal = (
  date: string,
  mealType: string,
  recipeUid: string | null = null,
  seq?: number,
) => ({
  date,
  mealType,
  ...(seq === undefined ? {} : { seq }),
  recipeUid,
});

/** A valid one-day plan with an empty slot; override what the test is about. */
export function planData(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    name: `Plan ${unique()}`,
    planType: 'day',
    startDate: '2026-12-07',
    endDate: '2026-12-07',
    mealTypes: ['comida'],
    meals: [meal('2026-12-07', 'comida')],
    ...overrides,
  };
}

/** Saves a plan and fails loudly when the API does not answer 201. */
export async function createPlan(
  token: string,
  overrides: Record<string, unknown> = {},
): Promise<Plan> {
  const response = await putPlan(token, planData(overrides));
  if (response.status !== 201)
    throw new Error(`Could not create plan: ${response.status} ${response.text}`);
  return response.body.data;
}
