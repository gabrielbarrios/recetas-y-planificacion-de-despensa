import { normalizeName } from '@despensa/shared';
import { recipeDataSchema } from '@despensa/validation';
import type { Recipe } from '@despensa/types';
import { RECIPES_TABLE, RECIPE_UID } from '../../catalog/models';
import { replaceRecipeComponents } from '../../recipes/components';
import { resolveRecipeReferences, type RecipeReferences } from '../../recipes/references';
import { RECIPE_POPULATE, serializeOwnRecipe } from '../../recipes/serialize';
import { forbidden, notFound } from '../../utils/api-error';
import type { SyncedEntity, SyncedRow } from '../synced-resource';

/** True for a recipe any signed-in user may read. */
export const isPublicLive = (row: SyncedRow): boolean =>
  row.visibility === 'public' && !row.deletedAt;

/**
 * Recipes (docs/API_SPECIFICATION.md §5). The row holds the scalar fields,
 * the meal types and the image; ingredients and steps are component rows
 * written in `afterSave`.
 */
export const recipeEntity: SyncedEntity<typeof recipeDataSchema, Recipe, RecipeReferences> = {
  entity: 'recipe',
  contentType: RECIPE_UID,
  dataSchema: recipeDataSchema,
  populate: RECIPE_POPULATE,

  toAttributes(data, references) {
    return {
      name: data.name,
      nameNormalized: normalizeName(data.name),
      visibility: data.visibility,
      servings: data.servings,
      durationMinutes: data.durationMinutes,
      difficulty: data.difficulty,
      cost: data.cost,
      videoUrl: data.videoUrl,
      mealTypes: { set: references.mealTypeIds },
    };
  },

  serialize: serializeOwnRecipe,

  // A public recipe is visible to everyone, so its existence is no secret:
  // writing to it is forbidden. A private one must look like it is not there.
  foreignError: (row) => (isPublicLive(row) ? forbidden() : notFound()),

  beforeWrite: ({ ownerId, data }) => resolveRecipeReferences(ownerId, data),

  afterSave: ({ trx, row, data, prepared }) => replaceRecipeComponents(trx, row.id, data, prepared),

  // A deleted recipe drops its share link for good (recipes/share.ts): the
  // link already stops working with the delete; this forgets the secret too.
  afterDelete: async ({ trx, row }) => {
    await trx.raw(
      `UPDATE ${RECIPES_TABLE} SET share_token = NULL, share_token_hash = NULL, shared_at = NULL
        WHERE id = ? AND share_token_hash IS NOT NULL`,
      [row.id],
    );
  },
};
