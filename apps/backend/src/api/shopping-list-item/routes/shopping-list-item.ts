import { writeRateLimit } from '../../../utils/limiters';

/**
 * Custom routes only (docs/API_SPECIFICATION.md §7). Products are written
 * with their list (PUT /shopping-lists/:uid) and read through the change
 * feed; the only thing done to one on its own is marking it.
 */
export default {
  routes: [
    {
      method: 'PATCH',
      path: '/shopping-list-items/:uid',
      handler: 'shopping-list-item.check',
      config: { middlewares: [writeRateLimit] },
    },
  ],
};
