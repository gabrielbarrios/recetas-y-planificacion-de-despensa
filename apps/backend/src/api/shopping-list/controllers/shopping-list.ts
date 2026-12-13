import { shoppingListEntity } from '../../../sync/entities/shopping-list';
import { createSyncedController } from '../../../sync/synced-resource';

const synced = createSyncedController(shoppingListEntity);

export default {
  /** PUT /shopping-lists/:uid: creates the list or regenerates it, products included. */
  put: synced.put,
};
