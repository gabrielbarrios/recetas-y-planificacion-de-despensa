import { ingredientDataSchema } from '@despensa/validation';
import type { CustomIngredient } from '@despensa/types';
import { INGREDIENTS_TABLE, INGREDIENT_UID } from '../../catalog/models';
import { findGlobalIngredientByName, toCatalogIngredient } from '../../catalog/read';
import { commonFields, type SyncedRow } from '../synced-resource';
import { customCatalogEntity, mergedIntoUid } from './custom-catalog';

export function serializeCustomIngredient(row: SyncedRow): CustomIngredient {
  return {
    ...commonFields(row),
    name: String(row.name),
    scope: 'custom',
    mergedIntoUid: mergedIntoUid(row),
  };
}

/** Custom ingredients of a user (docs/API_SPECIFICATION.md §3). */
export const ingredientEntity = customCatalogEntity({
  entity: 'ingredient',
  contentType: INGREDIENT_UID,
  table: INGREDIENTS_TABLE,
  dataSchema: ingredientDataSchema,
  recipeColumn: 'ingredient_id',
  messages: {
    duplicate: 'Ya tienes un ingrediente con ese nombre.',
    inUse: 'No se puede eliminar: alguna de tus recetas usa este ingrediente.',
  },
  async findGlobal(name) {
    const row = await findGlobalIngredientByName(name);
    return row ? toCatalogIngredient(row) : null;
  },
  attributes: () => ({}),
  serialize: serializeCustomIngredient,
});
