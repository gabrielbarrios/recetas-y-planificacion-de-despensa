import { publicRecipesQuerySchema, recipeCopySchema } from '@despensa/validation';
import { recipeEntity, isPublicLive } from '../../../sync/entities/recipe';
import { copyRecipe } from '../../../recipes/copy';
import { readUploadedImage, removeRecipeImage, setRecipeImage } from '../../../recipes/image';
import { searchPublicRecipes } from '../../../recipes/public';
import { shareRecipe, unshareRecipe } from '../../../recipes/share';
import { findSavedRecipeIds } from '../../../recipes/saved';
import { serializeRecipe, type RecipeRow } from '../../../recipes/serialize';
import {
  createSyncedController,
  findByUid,
  readOpId,
  readOptionalOpId,
  readUid,
} from '../../../sync/synced-resource';
import { notFound, validationError } from '../../../utils/api-error';
import { requestBody, requireUser, type Ctx } from '../../../utils/context';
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

  /**
   * POST /recipes/:uid/copies: saves a copy of somebody else's public recipe
   * (`:uid`) as a recipe of the caller, under the uid of the body.
   */
  async copy(ctx: Ctx): Promise<void> {
    const user = requireUser(ctx);
    const sourceUid = readUid(ctx);
    const opId = readOpId(ctx);

    // Field errors are reported relative to `data`, as in every PUT.
    const raw = requestBody(ctx);
    const body = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
    if (typeof body.data !== 'object' || body.data === null || Array.isArray(body.data)) {
      throw validationError([{ path: 'data', message: 'Faltan los datos del recurso.' }]);
    }
    const { uid } = parseOrThrow(recipeCopySchema.shape.data, body.data);

    const result = await copyRecipe({ ownerId: user.id, sourceUid, uid, opId });
    ctx.status = result.created ? 201 : 200;
    ctx.body = result.meta ? { data: result.record, meta: result.meta } : { data: result.record };
  },

  /** PUT /recipes/:uid/share: creates the share link, or answers the existing one. */
  async share(ctx: Ctx): Promise<void> {
    const user = requireUser(ctx);
    const uid = readUid(ctx);
    const opId = readOptionalOpId(ctx);
    const result = await shareRecipe({ ownerId: user.id, uid, opId });
    ctx.status = result.created ? 201 : 200;
    ctx.body = { data: result.share };
  },

  /** DELETE /recipes/:uid/share: revokes the link. */
  async unshare(ctx: Ctx): Promise<void> {
    const user = requireUser(ctx);
    const uid = readUid(ctx);
    const opId = readOptionalOpId(ctx);
    await unshareRecipe({ ownerId: user.id, uid, opId });
    ctx.status = 204;
    ctx.body = null;
  },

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
