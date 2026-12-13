import type { SyncedEntity } from '../synced-resource';
import { ingredientEntity } from './ingredient';
import { pantryPlanEntity } from './pantry-plan';
import { recipeEntity } from './recipe';
import { savedRecipeEntity } from './saved-recipe';
import { shoppingListEntity, shoppingListItemEntity } from './shopping-list';
import { storeEntity } from './store';
import { unitEntity } from './unit';

/**
 * Registry of synced entities. The change feed, its indexes and the
 * permission of each write route are derived from this list: a new entity
 * only has to be added here (and get its routes).
 */
export const syncedEntities: readonly SyncedEntity[] = [
  storeEntity,
  ingredientEntity,
  unitEntity,
  recipeEntity,
  savedRecipeEntity,
  pantryPlanEntity,
  shoppingListEntity,
  shoppingListItemEntity,
] as unknown[] as SyncedEntity[];

export {
  ingredientEntity,
  pantryPlanEntity,
  recipeEntity,
  savedRecipeEntity,
  shoppingListEntity,
  shoppingListItemEntity,
  storeEntity,
  unitEntity,
};
