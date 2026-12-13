import { planDataSchema } from '@despensa/validation';
import type { Plan } from '@despensa/types';
import { replacePlanMeals } from '../../plans/meals';
import { PANTRY_PLAN_UID } from '../../plans/models';
import { resolvePlanReferences, type PlanReferences } from '../../plans/references';
import { PLAN_POPULATE, serializePlan } from '../../plans/serialize';
import { deleteListOfPlan } from '../../shopping/items';
import type { SyncedEntity } from '../synced-resource';

/**
 * Pantry plans (docs/API_SPECIFICATION.md §7). The row holds the scalar
 * fields, the meal types and the filters; the meals are component rows
 * written in `afterSave`.
 *
 * A plan copies the uid and the name of each recipe it uses, and nothing
 * ever rewrites those copies: deleting or hiding a recipe leaves every plan
 * as it was (docs/DATABASE.md §6).
 */
export const pantryPlanEntity: SyncedEntity<typeof planDataSchema, Plan, PlanReferences> = {
  entity: 'pantry-plan',
  contentType: PANTRY_PLAN_UID,
  dataSchema: planDataSchema,
  populate: PLAN_POPULATE,

  toAttributes(data, references) {
    return {
      name: data.name,
      planType: data.planType,
      startDate: data.startDate,
      endDate: data.endDate,
      filters: data.filters,
      mealTypes: { set: references.mealTypeIds },
    };
  },

  serialize: serializePlan,

  beforeWrite: ({ ownerId, data, existing }) => resolvePlanReferences(ownerId, data, existing),

  afterSave: ({ trx, row, prepared }) => replacePlanMeals(trx, row.id, prepared.meals),

  // The shopping list of a plan and its products go with it, in the same
  // transaction (docs/DATABASE.md §6).
  afterDelete: ({ trx, ownerId, opId, row }) =>
    deleteListOfPlan(trx, { ownerId, planId: row.id, opId }),
};
