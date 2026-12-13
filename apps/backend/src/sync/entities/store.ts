import { normalizeName } from '@despensa/shared';
import { storeDataSchema } from '@despensa/validation';
import type { Store } from '@despensa/types';
import { duplicate } from '../../utils/api-error';
import { commonFields, type SyncedEntity, type SyncedRow } from '../synced-resource';

export const STORE_UID = 'api::store.store';

/** Unique partial index (owner_id, name_normalized) WHERE deleted_at IS NULL. */
export const STORE_NAME_INDEX = 'stores_owner_name_live_uq';

const duplicateName = () =>
  duplicate('Ya tienes una tienda con ese nombre.', [
    { path: 'name', message: 'Ya tienes una tienda con ese nombre.' },
  ]);

export function serializeStore(row: SyncedRow): Store {
  return {
    ...commonFields(row),
    name: String(row.name),
    description:
      typeof row.description === 'string' && row.description !== '' ? row.description : null,
  };
}

/** First synced entity and reference implementation (docs/API_SPECIFICATION.md §4). */
export const storeEntity: SyncedEntity<typeof storeDataSchema, Store> = {
  entity: 'store',
  contentType: STORE_UID,
  dataSchema: storeDataSchema,

  toAttributes(data) {
    return {
      name: data.name,
      nameNormalized: normalizeName(data.name),
      description: data.description,
    };
  },

  serialize: serializeStore,

  async beforeWrite({ ownerId, uid, data }) {
    // A user cannot have two live stores with the same name, ignoring case,
    // accents and extra spaces.
    const clash = await strapi.db.query(STORE_UID).findOne({
      select: ['id'],
      where: {
        owner: { id: ownerId },
        nameNormalized: normalizeName(data.name),
        deletedAt: { $null: true },
        uid: { $ne: uid },
      },
    });
    if (clash) throw duplicateName();
  },

  // Backstop for the same rule, enforced by the database.
  translateConstraint(constraint) {
    return constraint === STORE_NAME_INDEX ? duplicateName() : null;
  },
};
