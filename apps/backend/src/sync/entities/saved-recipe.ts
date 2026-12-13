import { savedRecipeDataSchema } from '@despensa/validation';
import type { SavedRecipe } from '@despensa/types';
import { RECIPE_UID, SAVED_RECIPE_UID } from '../../catalog/models';
import { notFound, validationError } from '../../utils/api-error';
import { commonFields, type SyncedEntity, type SyncedRow } from '../synced-resource';
import { isPublicLive } from './recipe';

/** Unique partial index (owner_id, recipe_id) WHERE deleted_at IS NULL. */
export const SAVED_RECIPE_INDEX = 'saved_recipes_owner_recipe_live_uq';

const SAVED_RECIPE_POPULATE = { recipe: { select: ['id', 'uid'] } } as const;

interface SavedRecipeRow extends SyncedRow {
  recipe?: { id: number; uid: string } | null;
}

export function serializeSavedRecipe(row: SyncedRow): SavedRecipe {
  return {
    ...commonFields(row),
    // The recipe row is never physically deleted, so the link always has one.
    recipeUid: String((row as SavedRecipeRow).recipe?.uid ?? ''),
  };
}

const OWN_RECIPE = 'No puedes guardar una receta tuya.';

/** The caller's live link to a recipe, if any, other than the one being written. */
async function findOtherLiveLink(
  ownerId: number,
  recipeId: number,
  uid: string,
): Promise<SyncedRow | null> {
  const row: SyncedRow | null = await strapi.db.query(SAVED_RECIPE_UID).findOne({
    where: {
      owner: { id: ownerId },
      recipe: { id: recipeId },
      deletedAt: { $null: true },
      uid: { $ne: uid },
    },
    populate: { owner: { select: ['id'] }, ...SAVED_RECIPE_POPULATE },
  });
  return row;
}

function findRecipe(recipeUid: string): Promise<SyncedRow | null> {
  return strapi.db.query(RECIPE_UID).findOne({
    select: ['id', 'visibility', 'deletedAt'],
    where: { uid: recipeUid },
    populate: { owner: { select: ['id'] } },
  });
}

/**
 * Saved recipes (docs/API_SPECIFICATION.md §6): the link between a user and
 * a public recipe of somebody else. The recipe itself never travels in the
 * user's change feed; the client refreshes its copy with
 * POST /saved-recipes/check.
 *
 * The link is not touched when the recipe later becomes private or is
 * deleted (decision Q-05): it stays, pointing at a recipe its owner can no
 * longer read, and `check` reports that recipe as unavailable.
 */
export const savedRecipeEntity: SyncedEntity<
  typeof savedRecipeDataSchema,
  SavedRecipe,
  { recipeId: number }
> = {
  entity: 'saved-recipe',
  contentType: SAVED_RECIPE_UID,
  dataSchema: savedRecipeDataSchema,
  populate: SAVED_RECIPE_POPULATE,

  toAttributes: (_data, prepared) => ({ recipe: prepared.recipeId }),

  serialize: serializeSavedRecipe,

  // Saving a recipe twice (two devices, or a retry under a new uid) answers
  // with the link that already exists instead of creating a second one. Only
  // for a recipe the caller may save right now: anything else falls through
  // to the checks of `beforeWrite`.
  async resolve({ ownerId, uid, data }) {
    const recipe = await findRecipe(data.recipeUid);
    if (!recipe || recipe.owner?.id === ownerId || !isPublicLive(recipe)) return null;

    const other = await findOtherLiveLink(ownerId, recipe.id, uid);
    if (!other) return null;
    return {
      record: serializeSavedRecipe(other),
      meta: { resolvedTo: 'existing', existingUid: other.uid },
    };
  },

  async beforeWrite({ ownerId, data }) {
    const recipe = await findRecipe(data.recipeUid);
    // A private or deleted recipe of somebody else looks like a missing one.
    if (!recipe) throw notFound();
    if (recipe.owner?.id === ownerId) {
      throw validationError([{ path: 'recipeUid', message: OWN_RECIPE }], OWN_RECIPE);
    }
    if (!isPublicLive(recipe)) throw notFound();
    return { recipeId: recipe.id };
  },

  // The unique index on (owner, recipe) backs `resolve` up: a violation makes
  // the write run again, and that run finds the link that won.
};
