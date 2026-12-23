import { sharedRecipeRateLimit, writeRateLimit } from '../../../utils/limiters';

/**
 * Recipes shared by link (docs/API_SPECIFICATION.md §6, "Receta
 * compartida"). Reading needs no session; saving a copy does.
 */
export default {
  routes: [
    {
      method: 'GET',
      path: '/shared-recipes/:token',
      handler: 'shared-recipe.get',
      config: { middlewares: [sharedRecipeRateLimit] },
    },
    {
      method: 'POST',
      path: '/shared-recipes/:token/copies',
      handler: 'shared-recipe.copy',
      config: { middlewares: [writeRateLimit] },
    },
  ],
};
