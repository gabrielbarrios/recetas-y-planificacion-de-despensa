import { storeEntity, STORE_UID, serializeStore } from '../../../sync/entities/store';
import { createSyncedController, type SyncedRow } from '../../../sync/synced-resource';
import { requireUser, type Ctx } from '../../../utils/context';

const synced = createSyncedController(storeEntity);

export default {
  /** GET /stores: live stores of the caller, by name. */
  async list(ctx: Ctx): Promise<void> {
    const user = requireUser(ctx);
    const rows: SyncedRow[] = await strapi.db.query(STORE_UID).findMany({
      where: { owner: { id: user.id }, deletedAt: { $null: true } },
      orderBy: [{ nameNormalized: 'asc' }, { id: 'asc' }],
    });
    ctx.body = { data: rows.map(serializeStore) };
  },

  put: synced.put,
  remove: synced.remove,
};
