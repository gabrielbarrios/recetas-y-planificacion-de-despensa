import { syncChangesQuerySchema } from '@despensa/validation';
import { getSyncStatus, listChanges } from '../../../sync/changes';
import { requireUser, type Ctx } from '../../../utils/context';
import { parseOrThrow } from '../../../utils/validate';

export default {
  /** GET /sync/changes?cursor=&limit= */
  async changes(ctx: Ctx): Promise<void> {
    const user = requireUser(ctx);
    const { cursor, limit } = parseOrThrow(syncChangesQuerySchema, ctx.query);
    ctx.body = { data: await listChanges(user.id, cursor, limit) };
  },

  /** GET /sync/status */
  async status(ctx: Ctx): Promise<void> {
    const user = requireUser(ctx);
    ctx.body = { data: await getSyncStatus(user.id) };
  },
};
