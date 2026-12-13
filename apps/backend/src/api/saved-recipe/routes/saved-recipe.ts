import { savedCheckRateLimit, writeRateLimit } from '../../../utils/limiters';

/**
 * Custom routes only (docs/API_SPECIFICATION.md §6). Saved links have no
 * listing: they reach the device through the change feed.
 */
export default {
  routes: [
    {
      method: 'POST',
      path: '/saved-recipes/check',
      handler: 'saved-recipe.check',
      config: { middlewares: [savedCheckRateLimit] },
    },
    {
      method: 'PUT',
      path: '/saved-recipes/:uid',
      handler: 'saved-recipe.put',
      config: { middlewares: [writeRateLimit] },
    },
    {
      method: 'DELETE',
      path: '/saved-recipes/:uid',
      handler: 'saved-recipe.remove',
      config: { middlewares: [writeRateLimit] },
    },
  ],
};
