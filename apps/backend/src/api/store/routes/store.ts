import { writeRateLimit } from '../../../utils/limiters';

/**
 * Custom routes only: the content type has no core router, so Strapi's
 * auto-generated REST endpoints do not exist. Permissions are granted to the
 * authenticated role in src/bootstrap/permissions.ts.
 */
export default {
  routes: [
    { method: 'GET', path: '/stores', handler: 'store.list' },
    {
      method: 'PUT',
      path: '/stores/:uid',
      handler: 'store.put',
      config: { middlewares: [writeRateLimit] },
    },
    {
      method: 'DELETE',
      path: '/stores/:uid',
      handler: 'store.remove',
      config: { middlewares: [writeRateLimit] },
    },
  ],
};
