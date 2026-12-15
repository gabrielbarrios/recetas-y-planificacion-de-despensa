import { sharedListItemCheckSchema, uidSchema } from '@despensa/validation';
import { checkSharedItem, listSharedWithMe, readSharedList } from '../../../shopping/share';
import { readOptionalOpId } from '../../../sync/synced-resource';
import { notFound, validationError } from '../../../utils/api-error';
import { requestBody, requireUser, type Ctx } from '../../../utils/context';
import { parseOrThrow } from '../../../utils/validate';

const checkDataSchema = sharedListItemCheckSchema.shape.data;

/** Never stored by a cache, never indexed: the URL carries a secret. */
function privateResponse(ctx: Ctx): void {
  ctx.set('Cache-Control', 'no-store');
  ctx.set('X-Robots-Tag', 'noindex');
}

const tokenOf = (ctx: Ctx): string => String((ctx.params as { token?: unknown }).token ?? '');

export default {
  /** GET /shared-lists: the lists shared with the caller. */
  async index(ctx: Ctx): Promise<void> {
    const user = requireUser(ctx);
    privateResponse(ctx);
    ctx.body = { data: await listSharedWithMe(user.id) };
  },

  /** GET /shared-lists/:token: reads the list; the first visit of a non-owner joins it. */
  async get(ctx: Ctx): Promise<void> {
    const user = requireUser(ctx);
    privateResponse(ctx);
    ctx.body = { data: await readSharedList(user.id, tokenOf(ctx)) };
  },

  /** PATCH /shared-lists/:token/items/:itemUid: marks a product, as the owner or a member. */
  async check(ctx: Ctx): Promise<void> {
    const user = requireUser(ctx);
    privateResponse(ctx);
    const itemUid = uidSchema.safeParse((ctx.params as { itemUid?: unknown }).itemUid);
    // A malformed uid cannot match any product.
    if (!itemUid.success) throw notFound();
    const opId = readOptionalOpId(ctx);

    const raw = requestBody(ctx);
    const body = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
    if (typeof body.data !== 'object' || body.data === null || Array.isArray(body.data)) {
      throw validationError([{ path: 'data', message: 'Faltan los datos del recurso.' }]);
    }
    const data = parseOrThrow(checkDataSchema, body.data);

    ctx.body = {
      data: await checkSharedItem({
        userId: user.id,
        username: user.username,
        token: tokenOf(ctx),
        itemUid: itemUid.data,
        opId,
        data,
      }),
    };
  },
};
