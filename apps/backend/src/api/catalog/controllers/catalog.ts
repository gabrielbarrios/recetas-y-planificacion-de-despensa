import { catalogQuerySchema } from '@despensa/validation';
import { readCatalog } from '../../../catalog/read';
import { getCatalogVersion } from '../../../catalog/version';
import { requireUser, type Ctx } from '../../../utils/context';
import { parseOrThrow } from '../../../utils/validate';

export default {
  /** GET /catalog?since= : the global catalog, or 304 when the client already has it. */
  async get(ctx: Ctx): Promise<void> {
    requireUser(ctx);
    const { since } = parseOrThrow(catalogQuerySchema, ctx.query);

    if (since !== undefined && since === (await getCatalogVersion())) {
      ctx.status = 304;
      ctx.body = null;
      return;
    }
    ctx.body = { data: await readCatalog() };
  },
};
