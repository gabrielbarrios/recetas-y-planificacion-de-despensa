import { sharedListRateLimit, writeRateLimit } from '../../../utils/limiters';

/**
 * Shopping lists shared by link (docs/API_SPECIFICATION.md §7, "Lista
 * compartida"). Every route needs a session: opening a link joins its list.
 */
export default {
  routes: [
    {
      method: 'GET',
      path: '/shared-lists',
      handler: 'shared-list.index',
      config: { middlewares: [sharedListRateLimit] },
    },
    {
      method: 'GET',
      path: '/shared-lists/:token',
      handler: 'shared-list.get',
      config: { middlewares: [sharedListRateLimit] },
    },
    {
      method: 'PATCH',
      path: '/shared-lists/:token/items/:itemUid',
      handler: 'shared-list.check',
      config: { middlewares: [writeRateLimit] },
    },
  ],
};
