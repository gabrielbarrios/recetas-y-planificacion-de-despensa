import { ingredientEntity } from '../../../sync/entities/ingredient';
import { createSyncedController } from '../../../sync/synced-resource';

/** PUT and DELETE /ingredients/:uid (docs/API_SPECIFICATION.md §3). */
export default createSyncedController(ingredientEntity);
