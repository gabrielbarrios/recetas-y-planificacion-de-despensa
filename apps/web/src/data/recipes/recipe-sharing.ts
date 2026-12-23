import { SHARED_RECIPE_PATH } from '@despensa/shared';
import type { RecipeShare } from '@despensa/types';
import type { SharedRecipesApi } from '../api/shared-recipes-api';
import type { LocalRecipe } from '../local/records';
import type { RecipesRepository } from '../repositories/recipes-repository';

/** The recipe has not reached the server yet: there is nothing to share. */
export class RecipeNotSyncedError extends Error {
  override readonly name = 'RecipeNotSyncedError';

  constructor(readonly recipeUid: string) {
    super(`The recipe "${recipeUid}" has not reached the server yet.`);
  }
}

export interface RecipeSharingOptions {
  api: Pick<SharedRecipesApi, 'share' | 'unshare'>;
  recipes: Pick<RecipesRepository, 'applyShare'>;
  /** Asks for a sync cycle, so the change reaches the device's copy and other devices. */
  requestSync?: () => void;
}

/** Address of the shared page of a recipe: `<origin>/receta-compartida/?t=<token>`. */
export function sharedRecipeUrl(origin: string, token: string): string {
  return `${origin.replace(/\/+$/, '')}${SHARED_RECIPE_PATH}?t=${encodeURIComponent(token)}`;
}

/**
 * Sharing one of the user's recipes by link (TASKS P.2): anyone with the
 * link sees it without an account, until the owner stops sharing it. Both
 * actions need a connection; what the server answers is written on the
 * device at once.
 */
export class RecipeSharing {
  constructor(private readonly options: RecipeSharingOptions) {}

  async share(recipe: Pick<LocalRecipe, 'uid' | 'version'>): Promise<RecipeShare> {
    // Version 0: created on this device and not sent yet. The server would answer 404.
    if (recipe.version === 0) throw new RecipeNotSyncedError(recipe.uid);
    const share = await this.options.api.share(recipe.uid);
    await this.options.recipes.applyShare(recipe.uid, share);
    this.options.requestSync?.();
    return share;
  }

  async unshare(recipe: Pick<LocalRecipe, 'uid'>): Promise<void> {
    await this.options.api.unshare(recipe.uid);
    await this.options.recipes.applyShare(recipe.uid, null);
    this.options.requestSync?.();
  }
}
