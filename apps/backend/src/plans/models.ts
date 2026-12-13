/**
 * Content type and real table names of pantry plans (docs/DATABASE.md §5).
 * Raw SQL uses these constants; bootstrap checks them against Strapi's
 * metadata so a rename fails at start, not at the first write.
 */
export const PANTRY_PLAN_UID = 'api::pantry-plan.pantry-plan';
export const PLAN_MEAL_COMPONENT = 'plan.meal';

export const PANTRY_PLANS_TABLE = 'pantry_plans';
/** One row per slot; `meal_type_id` and `recipe_id` are real columns. */
export const PLAN_MEALS_TABLE = 'components_plan_meals';
/** Links a plan to its meal rows: (entity_id, cmp_id, component_type, field, order). */
export const PLAN_COMPONENTS_TABLE = 'pantry_plans_cmps';
