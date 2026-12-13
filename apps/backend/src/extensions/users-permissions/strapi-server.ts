import type { Core } from '@strapi/strapi';
import { extendAuthController, me, type AuthController } from '../../auth/controller';
import { isSessionOpen } from '../../auth/session-check';
import { authRateLimit } from '../../utils/limiters';

interface PluginRoute {
  method: string;
  path: string;
  handler: string;
  config?: { middlewares?: unknown[]; prefix?: string } & Record<string, unknown>;
  [key: string]: unknown;
}

interface JwtService {
  verify(token: string): Promise<{ id?: unknown; sessionId?: unknown }>;
  [method: string]: unknown;
}

interface UsersPermissionsPlugin {
  services: {
    jwt: (deps: { strapi: Core.Strapi }) => JwtService;
    [name: string]: unknown;
  };
  controllers: {
    auth: (deps: { strapi: Core.Strapi }) => AuthController;
    user: Record<string, unknown>;
    [name: string]: unknown;
  };
  routes: {
    'content-api': { routes: PluginRoute[] };
    [name: string]: unknown;
  };
}

/**
 * The only users-permissions content API routes version 1 exposes. Everything
 * else the plugin ships is removed, not just left without permission:
 * third-party providers (/connect, /auth/:provider/callback), email
 * confirmation, session listing, and the /users, /roles and /permissions CRUD.
 */
const KEPT_ROUTES: Record<string, { rateLimited: boolean; public: boolean }> = {
  'POST /auth/local': { rateLimited: true, public: true },
  'POST /auth/local/register': { rateLimited: true, public: true },
  'POST /auth/forgot-password': { rateLimited: true, public: true },
  'POST /auth/reset-password': { rateLimited: true, public: true },
  'POST /auth/refresh': { rateLimited: false, public: true },
  'POST /auth/change-password': { rateLimited: true, public: false },
  'POST /auth/logout': { rateLimited: false, public: false },
  'GET /users/me': { rateLimited: false, public: false },
};

export default (plugin: UsersPermissionsPlugin): UsersPermissionsPlugin => {
  const contentApi = plugin.routes['content-api'];

  contentApi.routes = contentApi.routes
    .filter((route) => `${route.method} ${route.path}` in KEPT_ROUTES)
    .map((route) => {
      const kept = KEPT_ROUTES[`${route.method} ${route.path}`];
      // Bodies are validated by the wrapped controller with @despensa/validation;
      // the plugin's own rate limiter (keyed by e-mail) is replaced by ours (by IP).
      const { request: _request, response: _response, ...rest } = route;
      return {
        ...rest,
        config: {
          ...route.config,
          middlewares: kept.rateLimited ? [authRateLimit] : [],
          // Public routes skip authentication altogether: a client that still
          // sends an expired access token must be able to log in or refresh.
          ...(kept.public ? { auth: false } : {}),
        },
      };
    });

  const createAuth = plugin.controllers.auth;
  plugin.controllers.auth = ({ strapi }) => extendAuthController(createAuth({ strapi }), strapi);

  plugin.controllers.user = { ...plugin.controllers.user, me };

  // An access token is only as good as its session: once the session is
  // gone (logout, password change) the token is rejected at once instead of
  // working until it expires. `verify` is what the authentication strategy
  // calls for every request that carries a token.
  const createJwt = plugin.services.jwt;
  plugin.services.jwt = ({ strapi }) => {
    const jwt = createJwt({ strapi });
    const verify = jwt.verify.bind(jwt);
    jwt.verify = async (token: string) => {
      const payload = await verify(token);
      const { sessionId } = payload;
      if (typeof sessionId !== 'string' || !(await isSessionOpen(strapi, sessionId))) {
        throw new Error('Invalid token.');
      }
      return payload;
    };
    return jwt;
  };

  return plugin;
};
