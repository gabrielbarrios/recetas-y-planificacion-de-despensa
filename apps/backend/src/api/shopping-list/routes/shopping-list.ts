import { writeRateLimit } from '../../../utils/limiters';

/**
 * Custom routes only (docs/API_SPECIFICATION.md §7). A list has no read and
 * no delete of its own: it reaches the device through the change feed and
 * goes away with its plan.
 */
export default {
  routes: [
    {
      method: 'PUT',
      path: '/shopping-lists/:uid',
      handler: 'shopping-list.put',
      config: { middlewares: [writeRateLimit] },
    },
  ],
};
