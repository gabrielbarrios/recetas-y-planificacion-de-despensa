import { pantryPlanEntity } from '../../../sync/entities/pantry-plan';
import { createSyncedController } from '../../../sync/synced-resource';

const synced = createSyncedController(pantryPlanEntity);

export default {
  put: synced.put,
  remove: synced.remove,
};
