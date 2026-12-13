import { unitEntity } from '../../../sync/entities/unit';
import { createSyncedController } from '../../../sync/synced-resource';

/** PUT and DELETE /units/:uid (docs/API_SPECIFICATION.md §3). */
export default createSyncedController(unitEntity);
