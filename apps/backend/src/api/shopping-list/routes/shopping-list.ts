import { writeRateLimit } from '../../../utils/limiters';

/**
 * Custom routes only (docs/API_SPECIFICATION.md §7). A list has no read and
 * no delete of its own: it reaches the device through the change feed and
 * goes away with its plan. Its share link is created and revoked here; it is
 * opened through /shared-lists (api/shared-list).
 */
export default {
  routes: [
    {
      method: 'PUT',
      path: '/shopping-lists/:uid',
      handler: 'shopping-list.put',
      config: { middlewares: [writeRateLimit] },
    },
    {
      method: 'PUT',
      path: '/shopping-lists/:uid/share',
      handler: 'shopping-list.share',
      config: { middlewares: [writeRateLimit] },
    },
    {
      method: 'DELETE',
      path: '/shopping-lists/:uid/share',
      handler: 'shopping-list.unshare',
      config: { middlewares: [writeRateLimit] },
    },
  ],
};
