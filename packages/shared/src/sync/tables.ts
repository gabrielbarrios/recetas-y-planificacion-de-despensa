import type { TableName } from '../local-store';
import type { EntityName } from './protocol';

/** Local table that holds each synced entity. */
export const ENTITY_TABLES: Record<EntityName, TableName> = {
  store: 'stores',
  ingredient: 'ingredients',
  unit: 'units',
  recipe: 'recipes',
  'saved-recipe': 'savedRecipes',
  'pantry-plan': 'plans',
  'shopping-list': 'shoppingLists',
  'shopping-list-item': 'shoppingListItems',
};

/** Every table a sync cycle may write to. */
export const SYNC_TABLES: TableName[] = [
  ...new Set<TableName>(Object.values(ENTITY_TABLES)),
  'images',
  'outbox',
  'conflicts',
  'meta',
];
