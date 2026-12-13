import { publicRecipesQuerySchema } from '@despensa/validation';
import { recipeEntity, isPublicLive } from '../../../sync/entities/recipe';
import { readUploadedImage, removeRecipeImage, setRecipeImage } from '../../../recipes/image';
import { searchPublicRecipes } from '../../../recipes/public';
import { findSavedRecipeIds } from '../../../recipes/saved';
import { serializeRecipe, type RecipeRow } from '../../../recipes/serialize';
import {
  createSyncedController,
  findByUid,
  readOpId,
  readUid,
} from '../../../sync/synced-resource';
import { notFound } from '../../../utils/api-error';
import { requireUser, type Ctx } from '../../../utils/context';
import { parseOrThrow } from '../../../utils/validate';

const synced = createSyncedController(recipeEntity);

export default {
  /** GET /recipes/public: live public recipes of every user, as cards. */
  async public(ctx: Ctx): Promise<void> {
    const user = requireUser(ctx);
    const query = parseOrThrow(publicRecipesQuerySchema, ctx.query);
    ctx.body = await searchPublicRecipes(user.id, query);
  },

  /**
   * GET /recipes/:uid. The owner reads their live recipes; anyone signed in
   * reads a public one. Everything else is 404, so a private recipe cannot be
   * told apart from one that does not exist.
   */
  async get(ctx: Ctx): Promise<void> {
    const user = requireUser(ctx);
    const uid = readUid(ctx);

    const row = (await findByUid(recipeEntity, uid)) as RecipeRow | null;
    if (!row || row.deletedAt) throw notFound();

    const isOwner = row.owner?.id === user.id;
    if (!isOwner && !isPublicLive(row)) throw notFound();

    const saved = isOwner ? new Set<number>() : await findSavedRecipeIds(user.id, [row.id]);
    ctx.body = { data: serializeRecipe(row, { userId: user.id, isSaved: saved.has(row.id) }) };
  },

  put: synced.put,
  remove: synced.remove,

  /** PUT /recipes/:uid/image (multipart/form-data, field `file`). */
  async putImage(ctx: Ctx): Promise<void> {
    const user = requireUser(ctx);
    const uid = readUid(ctx);
    const opId = readOpId(ctx);

    ctx.body = {
      data: await setRecipeImage({
        ownerId: user.id,
        uid,
        opId,
        readFile: () => readUploadedImage(ctx),
      }),
    };
  },

  /** DELETE /recipes/:uid/image */
  async removeImage(ctx: Ctx): Promise<void> {
    const user = requireUser(ctx);
    const uid = readUid(ctx);
    const opId = readOpId(ctx);

    ctx.body = { data: await removeRecipeImage({ ownerId: user.id, uid, opId }) };
  },
};
