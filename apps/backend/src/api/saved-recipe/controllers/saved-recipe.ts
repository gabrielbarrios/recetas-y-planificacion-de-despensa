import { savedRecipesCheckSchema } from '@despensa/validation';
import { checkSavedRecipes } from '../../../recipes/saved';
import { savedRecipeEntity } from '../../../sync/entities/saved-recipe';
import { createSyncedController } from '../../../sync/synced-resource';
import { requestBody, requireUser, type Ctx } from '../../../utils/context';
import { parseOrThrow } from '../../../utils/validate';

const synced = createSyncedController(savedRecipeEntity);

export default {
  put: synced.put,
  remove: synced.remove,

  /** POST /saved-recipes/check: refreshes the client's copies of other users' recipes. */
  async check(ctx: Ctx): Promise<void> {
    const user = requireUser(ctx);
    const { items } = parseOrThrow(savedRecipesCheckSchema, requestBody(ctx));
    ctx.status = 200;
    ctx.body = { data: await checkSavedRecipes(user.id, items) };
  },
};
