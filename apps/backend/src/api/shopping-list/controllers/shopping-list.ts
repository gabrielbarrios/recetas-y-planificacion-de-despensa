import { shareList, unshareList } from '../../../shopping/share';
import { shoppingListEntity } from '../../../sync/entities/shopping-list';
import { createSyncedController, readOptionalOpId, readUid } from '../../../sync/synced-resource';
import { requireUser, type Ctx } from '../../../utils/context';

const synced = createSyncedController(shoppingListEntity);

export default {
  /** PUT /shopping-lists/:uid: creates the list or regenerates it, products included. */
  put: synced.put,

  /** PUT /shopping-lists/:uid/share: creates the share link, or answers the existing one. */
  async share(ctx: Ctx): Promise<void> {
    const user = requireUser(ctx);
    const uid = readUid(ctx);
    const opId = readOptionalOpId(ctx);
    const result = await shareList({ ownerId: user.id, uid, opId });
    ctx.status = result.created ? 201 : 200;
    ctx.body = { data: result.share };
  },

  /** DELETE /shopping-lists/:uid/share: revokes the link and removes every member. */
  async unshare(ctx: Ctx): Promise<void> {
    const user = requireUser(ctx);
    const uid = readUid(ctx);
    const opId = readOptionalOpId(ctx);
    await unshareList({ ownerId: user.id, uid, opId });
    ctx.status = 204;
    ctx.body = null;
  },
};
