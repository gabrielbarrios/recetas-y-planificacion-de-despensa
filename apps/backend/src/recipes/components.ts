import type { Core } from '@strapi/strapi';
import type { RecipeData } from '@despensa/types';
import {
  RECIPE_COMPONENTS_TABLE,
  RECIPE_INGREDIENTS_TABLE,
  RECIPE_INGREDIENT_COMPONENT,
  RECIPE_STEPS_TABLE,
  RECIPE_STEP_COMPONENT,
  RECIPE_UID,
} from '../catalog/models';
import type { SqlExecutor } from '../sync/sync-state';
import type { RecipeReferences } from './references';

/**
 * Ingredients and steps are Strapi repeatable components (ARCHITECTURE D-10):
 * one row each in its component table, tied to the recipe and ordered by a
 * row in `recipes_cmps`. Strapi's document service writes them one row and
 * several statements at a time; a recipe is replaced as a whole on every PUT
 * and may carry 100 of each, so they are written here with one multi-row
 * INSERT per table instead. The layout is exactly the one Strapi generates
 * (the admin panel and `populate` read these rows as usual); bootstrap
 * verifies it with `assertRecipeLayout`.
 */

export const placeholders = (rows: number, columns: number): string =>
  Array.from({ length: rows }, () => `(${Array(columns).fill('?').join(', ')})`).join(', ');

export async function insertReturningIds(
  trx: SqlExecutor,
  table: string,
  columns: string[],
  rows: unknown[][],
): Promise<number[]> {
  const result = await trx.raw(
    `INSERT INTO ${table} (${columns.join(', ')}) VALUES ${placeholders(rows.length, columns.length)} RETURNING id`,
    rows.flat(),
  );
  // A single multi-row INSERT takes its ids from the sequence in VALUES order.
  return result.rows.map((row) => Number(row.id)).sort((a, b) => a - b);
}

async function link(
  trx: SqlExecutor,
  recipeId: number,
  field: 'ingredients' | 'steps',
  componentType: string,
  componentIds: number[],
): Promise<void> {
  await trx.raw(
    `INSERT INTO ${RECIPE_COMPONENTS_TABLE} (entity_id, cmp_id, component_type, field, "order")
     VALUES ${placeholders(componentIds.length, 5)}`,
    componentIds.flatMap((id, index) => [recipeId, id, componentType, field, index + 1]),
  );
}

/** Replaces the ingredient and step rows of a recipe, keeping the order of the request. */
export async function replaceRecipeComponents(
  trx: SqlExecutor,
  recipeId: number,
  data: RecipeData,
  references: RecipeReferences,
): Promise<void> {
  for (const table of [RECIPE_INGREDIENTS_TABLE, RECIPE_STEPS_TABLE]) {
    const field = table === RECIPE_INGREDIENTS_TABLE ? 'ingredients' : 'steps';
    await trx.raw(
      `DELETE FROM ${table} WHERE id IN (
         SELECT cmp_id FROM ${RECIPE_COMPONENTS_TABLE} WHERE entity_id = ? AND field = ?)`,
      [recipeId, field],
    );
  }
  await trx.raw(`DELETE FROM ${RECIPE_COMPONENTS_TABLE} WHERE entity_id = ?`, [recipeId]);

  const ingredientIds = await insertReturningIds(
    trx,
    RECIPE_INGREDIENTS_TABLE,
    ['ingredient_id', 'quantity_num', 'quantity_den', 'quantity_text', 'unit_id', 'store_id'],
    data.ingredients.map((line) => [
      references.ingredientIds.get(line.ingredientUid),
      line.quantity.num,
      line.quantity.den,
      line.quantity.text,
      references.unitIds.get(line.unitUid),
      line.storeUid === null ? null : (references.storeIds.get(line.storeUid) ?? null),
    ]),
  );
  await link(trx, recipeId, 'ingredients', RECIPE_INGREDIENT_COMPONENT, ingredientIds);

  const stepIds = await insertReturningIds(
    trx,
    RECIPE_STEPS_TABLE,
    ['text'],
    data.steps.map((step) => [step.text]),
  );
  await link(trx, recipeId, 'steps', RECIPE_STEP_COMPONENT, stepIds);
}

interface JoinTable {
  name?: string;
  joinColumn?: { name?: string };
  inverseJoinColumn?: { name?: string };
  orderColumnName?: string;
}

/**
 * Fails at start if Strapi no longer lays recipe components out the way
 * `replaceRecipeComponents` writes them (a Strapi upgrade, a renamed
 * attribute), instead of corrupting the first recipe saved afterwards.
 */
export function assertRecipeLayout(app: Core.Strapi): void {
  const expect = (what: string, actual: unknown, expected: string) => {
    if (actual !== expected) {
      throw new Error(
        `Recipe storage layout changed: ${what} is "${String(actual)}", expected "${expected}"`,
      );
    }
  };

  const recipe = app.db.metadata.get(RECIPE_UID);
  const attributes = recipe.attributes as Record<string, { joinTable?: JoinTable }>;
  const copiedFrom = (attributes as Record<string, { columnName?: string }>).copiedFromUid;
  expect('copiedFromUid column', copiedFrom?.columnName, 'copied_from_uid');
  for (const field of ['ingredients', 'steps']) {
    const joinTable = attributes[field]?.joinTable;
    expect(`${field} join table`, joinTable?.name, RECIPE_COMPONENTS_TABLE);
    expect(`${field} join column`, joinTable?.joinColumn?.name, 'entity_id');
    expect(`${field} inverse join column`, joinTable?.inverseJoinColumn?.name, 'cmp_id');
    expect(`${field} order column`, joinTable?.orderColumnName, 'order');
  }

  const line = app.db.metadata.get(RECIPE_INGREDIENT_COMPONENT);
  expect('ingredient component table', line.tableName, RECIPE_INGREDIENTS_TABLE);
  const lineAttributes = line.attributes as Record<
    string,
    { columnName?: string; joinColumn?: { name?: string } }
  >;
  for (const [attribute, column] of [
    ['ingredient', 'ingredient_id'],
    ['unit', 'unit_id'],
    ['store', 'store_id'],
  ] as const) {
    expect(`${attribute} column`, lineAttributes[attribute]?.joinColumn?.name, column);
  }
  for (const [attribute, column] of [
    ['quantityNum', 'quantity_num'],
    ['quantityDen', 'quantity_den'],
    ['quantityText', 'quantity_text'],
  ] as const) {
    expect(`${attribute} column`, lineAttributes[attribute]?.columnName, column);
  }

  const step = app.db.metadata.get(RECIPE_STEP_COMPONENT);
  expect('step component table', step.tableName, RECIPE_STEPS_TABLE);
}
