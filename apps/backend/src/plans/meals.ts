import type { Core } from '@strapi/strapi';
import { insertReturningIds, placeholders } from '../recipes/components';
import type { SqlExecutor } from '../sync/sync-state';
import {
  PANTRY_PLAN_UID,
  PLAN_COMPONENTS_TABLE,
  PLAN_MEALS_TABLE,
  PLAN_MEAL_COMPONENT,
} from './models';
import type { PlanMealWrite } from './references';

/**
 * Meals are a Strapi repeatable component, written the same way as the
 * ingredients of a recipe (see recipes/components.ts): a plan is replaced as
 * a whole on every PUT and may hold a month of slots, so its rows go in one
 * multi-row INSERT instead of Strapi's row-by-row writes. Four statements
 * whatever the number of meals.
 */
export async function replacePlanMeals(
  trx: SqlExecutor,
  planId: number,
  meals: readonly PlanMealWrite[],
): Promise<void> {
  await trx.raw(
    `DELETE FROM ${PLAN_MEALS_TABLE} WHERE id IN (
       SELECT cmp_id FROM ${PLAN_COMPONENTS_TABLE} WHERE entity_id = ? AND field = ?)`,
    [planId, 'meals'],
  );
  await trx.raw(`DELETE FROM ${PLAN_COMPONENTS_TABLE} WHERE entity_id = ?`, [planId]);
  if (meals.length === 0) return;

  const ids = await insertReturningIds(
    trx,
    PLAN_MEALS_TABLE,
    ['date', 'meal_type_id', 'seq', 'recipe_id', 'recipe_uid', 'recipe_name'],
    meals.map((meal) => [
      meal.date,
      meal.mealTypeId,
      meal.seq,
      meal.recipeId,
      meal.recipeUid,
      meal.recipeName,
    ]),
  );
  await trx.raw(
    `INSERT INTO ${PLAN_COMPONENTS_TABLE} (entity_id, cmp_id, component_type, field, "order")
     VALUES ${placeholders(ids.length, 5)}`,
    ids.flatMap((id, index) => [planId, id, PLAN_MEAL_COMPONENT, 'meals', index + 1]),
  );
}

interface JoinTable {
  name?: string;
  joinColumn?: { name?: string };
  inverseJoinColumn?: { name?: string };
  orderColumnName?: string;
}

/**
 * Fails at start if Strapi no longer lays plan meals out the way
 * `replacePlanMeals` writes them, instead of corrupting the first plan saved
 * afterwards.
 */
export function assertPlanLayout(app: Core.Strapi): void {
  const expect = (what: string, actual: unknown, expected: string) => {
    if (actual !== expected) {
      throw new Error(
        `Plan storage layout changed: ${what} is "${String(actual)}", expected "${expected}"`,
      );
    }
  };

  const plan = app.db.metadata.get(PANTRY_PLAN_UID);
  const joinTable = (plan.attributes as Record<string, { joinTable?: JoinTable }>).meals?.joinTable;
  expect('meals join table', joinTable?.name, PLAN_COMPONENTS_TABLE);
  expect('meals join column', joinTable?.joinColumn?.name, 'entity_id');
  expect('meals inverse join column', joinTable?.inverseJoinColumn?.name, 'cmp_id');
  expect('meals order column', joinTable?.orderColumnName, 'order');

  const meal = app.db.metadata.get(PLAN_MEAL_COMPONENT);
  expect('meal component table', meal.tableName, PLAN_MEALS_TABLE);
  const attributes = meal.attributes as Record<
    string,
    { columnName?: string; joinColumn?: { name?: string } }
  >;
  expect('mealType column', attributes.mealType?.joinColumn?.name, 'meal_type_id');
  expect('recipe column', attributes.recipe?.joinColumn?.name, 'recipe_id');
  for (const [attribute, column] of [
    ['date', 'date'],
    ['seq', 'seq'],
    ['recipeUid', 'recipe_uid'],
    ['recipeName', 'recipe_name'],
  ] as const) {
    expect(`${attribute} column`, attributes[attribute]?.columnName, column);
  }
}
