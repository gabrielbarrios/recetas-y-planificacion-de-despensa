import { sharedRecipeCopySchema } from '@despensa/validation';
import { copySharedRecipe, readSharedRecipe } from '../../../recipes/share';
import { readOpId } from '../../../sync/synced-resource';
import { validationError } from '../../../utils/api-error';
import { requestBody, requireUser, type Ctx } from '../../../utils/context';
import { parseOrThrow } from '../../../utils/validate';

/** Never stored by a shared cache, never indexed: the URL carries a secret. */
function privateResponse(ctx: Ctx): void {
  ctx.set('Cache-Control', 'no-store');
  ctx.set('X-Robots-Tag', 'noindex');
}

const tokenOf = (ctx: Ctx): string => String((ctx.params as { token?: unknown }).token ?? '');

/** The signed-in caller's id, or null on a request without a token (public role). */
function optionalUserId(ctx: Ctx): number | null {
  const id = (ctx.state.user as { id?: unknown } | undefined)?.id;
  return typeof id === 'number' ? id : null;
}

export default {
  /** GET /shared-recipes/:token: reads the recipe behind the link, with or without a session. */
  async get(ctx: Ctx): Promise<void> {
    privateResponse(ctx);
    ctx.body = { data: await readSharedRecipe(optionalUserId(ctx), tokenOf(ctx)) };
  },

  /**
   * POST /shared-recipes/:token/copies: saves a copy of the recipe behind
   * the link (private ones too) as a recipe of the caller, under the uid of
   * the body. Answers like POST /recipes/:uid/copies.
   */
  async copy(ctx: Ctx): Promise<void> {
    const user = requireUser(ctx);
    privateResponse(ctx);
    const opId = readOpId(ctx);

    // Field errors are reported relative to `data`, as in every PUT.
    const raw = requestBody(ctx);
    const body = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
    if (typeof body.data !== 'object' || body.data === null || Array.isArray(body.data)) {
      throw validationError([{ path: 'data', message: 'Faltan los datos del recurso.' }]);
    }
    const { uid } = parseOrThrow(sharedRecipeCopySchema.shape.data, body.data);

    const result = await copySharedRecipe({ ownerId: user.id, token: tokenOf(ctx), uid, opId });
    ctx.status = result.created ? 201 : 200;
    ctx.body = result.meta ? { data: result.record, meta: result.meta } : { data: result.record };
  },
};
