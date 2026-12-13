import type { Core } from '@strapi/strapi';

interface Router {
  type?: string;
  routes?: unknown[];
}

type RouterInput = Router | ((deps: { strapi: Core.Strapi }) => Router);

/** The only plugin whose content API is part of ours (docs/API_SPECIFICATION.md §2). */
const KEPT_PLUGIN = 'users-permissions';

const withoutContentApi = (router: Router): Router =>
  router.type === 'content-api' ? { ...router, routes: [] } : router;

/**
 * Removes the content API routes of every other plugin (`/api/upload*`,
 * `/api/email`, `/api/content-type-builder/*`, `/api/i18n/locales`, and
 * whatever a future plugin brings): nothing in the application uses them, so
 * they answer 404 like any other unknown route instead of 401/403. Their
 * services and their admin panel routes are untouched. Must run in
 * `register`, before Strapi mounts the routes.
 */
export function removeUnusedPluginRoutes(strapi: Core.Strapi): void {
  for (const [name, plugin] of Object.entries(strapi.plugins)) {
    if (name === KEPT_PLUGIN) continue;

    const routers = (plugin as unknown as { routes?: unknown }).routes;
    // An array is an admin router; only keyed routers can be content API ones.
    if (!routers || Array.isArray(routers) || typeof routers !== 'object') continue;

    const keyed = routers as Record<string, RouterInput>;
    for (const [key, router] of Object.entries(keyed)) {
      keyed[key] =
        typeof router === 'function'
          ? (deps) => withoutContentApi(router(deps))
          : withoutContentApi(router);
    }
  }
}
