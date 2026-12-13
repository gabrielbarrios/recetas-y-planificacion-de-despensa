import { writeRateLimit } from '../../../utils/limiters';

/**
 * Custom routes only (docs/API_SPECIFICATION.md §7). Plans have no listing
 * and no read: they reach the device through the change feed.
 */
export default {
  routes: [
    {
      method: 'PUT',
      path: '/pantry-plans/:uid',
      handler: 'pantry-plan.put',
      config: { middlewares: [writeRateLimit] },
    },
    {
      method: 'DELETE',
      path: '/pantry-plans/:uid',
      handler: 'pantry-plan.remove',
      config: { middlewares: [writeRateLimit] },
    },
  ],
};
