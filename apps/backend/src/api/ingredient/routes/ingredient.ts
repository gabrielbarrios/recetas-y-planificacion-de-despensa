import { writeRateLimit } from '../../../utils/limiters';

/** Custom routes only; the global catalog is read through GET /catalog. */
export default {
  routes: [
    {
      method: 'PUT',
      path: '/ingredients/:uid',
      handler: 'ingredient.put',
      config: { middlewares: [writeRateLimit] },
    },
    {
      method: 'DELETE',
      path: '/ingredients/:uid',
      handler: 'ingredient.remove',
      config: { middlewares: [writeRateLimit] },
    },
  ],
};
