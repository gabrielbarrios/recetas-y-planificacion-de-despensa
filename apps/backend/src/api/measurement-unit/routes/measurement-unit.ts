import { writeRateLimit } from '../../../utils/limiters';

/** Custom routes only; the global catalog is read through GET /catalog. */
export default {
  routes: [
    {
      method: 'PUT',
      path: '/units/:uid',
      handler: 'measurement-unit.put',
      config: { middlewares: [writeRateLimit] },
    },
    {
      method: 'DELETE',
      path: '/units/:uid',
      handler: 'measurement-unit.remove',
      config: { middlewares: [writeRateLimit] },
    },
  ],
};
