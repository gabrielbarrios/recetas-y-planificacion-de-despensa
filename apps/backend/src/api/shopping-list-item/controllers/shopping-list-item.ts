import { shoppingListItemCheckSchema } from '@despensa/validation';
import { checkItem } from '../../../shopping/check';
import { readOpId, readUid } from '../../../sync/synced-resource';
import { validationError } from '../../../utils/api-error';
import { requestBody, requireUser, type Ctx } from '../../../utils/context';
import { parseOrThrow } from '../../../utils/validate';

const checkDataSchema = shoppingListItemCheckSchema.shape.data;

export default {
  /** PATCH /shopping-list-items/:uid: marks or unmarks a product. */
  async check(ctx: Ctx): Promise<void> {
    const user = requireUser(ctx);
    const uid = readUid(ctx);
    const opId = readOpId(ctx);

    // Field errors are reported relative to `data`, as in every PUT.
    const raw = requestBody(ctx);
    const body = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
    if (typeof body.data !== 'object' || body.data === null || Array.isArray(body.data)) {
      throw validationError([{ path: 'data', message: 'Faltan los datos del recurso.' }]);
    }
    const data = parseOrThrow(checkDataSchema, body.data);

    ctx.status = 200;
    ctx.body = {
      data: await checkItem({ ownerId: user.id, username: user.username, uid, opId, data }),
    };
  },
};
