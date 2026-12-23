import { searchRateLimit, uploadRateLimit, writeRateLimit } from '../../../utils/limiters';

/**
 * Custom routes only (docs/API_SPECIFICATION.md §5). Own recipes have no
 * listing: they reach the device through the change feed.
 */
export default {
  routes: [
    // Before /recipes/:uid, which would take "public" for a uid.
    {
      method: 'GET',
      path: '/recipes/public',
      handler: 'recipe.public',
      config: { middlewares: [searchRateLimit] },
    },
    { method: 'GET', path: '/recipes/:uid', handler: 'recipe.get' },
    {
      method: 'PUT',
      path: '/recipes/:uid',
      handler: 'recipe.put',
      config: { middlewares: [writeRateLimit] },
    },
    {
      method: 'DELETE',
      path: '/recipes/:uid',
      handler: 'recipe.remove',
      config: { middlewares: [writeRateLimit] },
    },
    {
      method: 'POST',
      path: '/recipes/:uid/copies',
      handler: 'recipe.copy',
      config: { middlewares: [writeRateLimit] },
    },
    {
      method: 'PUT',
      path: '/recipes/:uid/share',
      handler: 'recipe.share',
      config: { middlewares: [writeRateLimit] },
    },
    {
      method: 'DELETE',
      path: '/recipes/:uid/share',
      handler: 'recipe.unshare',
      config: { middlewares: [writeRateLimit] },
    },
    {
      method: 'PUT',
      path: '/recipes/:uid/image',
      handler: 'recipe.putImage',
      config: { middlewares: [uploadRateLimit] },
    },
    {
      method: 'DELETE',
      path: '/recipes/:uid/image',
      handler: 'recipe.removeImage',
      config: { middlewares: [writeRateLimit] },
    },
  ],
};
