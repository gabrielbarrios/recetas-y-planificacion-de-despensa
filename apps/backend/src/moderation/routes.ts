import type { Core } from '@strapi/strapi';
import { ZodError } from 'zod';
import { ApiError, forbidden, validationError } from '../utils/api-error';
import { requestBody, type Ctx } from '../utils/context';
import { zodIssuesToDetails } from '../utils/validate';
import { candidatesQuerySchema, listCandidates, promote, promoteSchema } from './service';

/** Prefix of the moderation routes in the admin API (not under /api). */
export const MODERATION_PREFIX = '/despensa/moderation';

type Handler = (ctx: Ctx) => Promise<void>;

/**
 * Admin API routes are outside the /api error middleware, so the documented
 * error format is applied here. Only super admins get in: promoting a name
 * changes the catalog of every user.
 */
function adminAction(strapi: Core.Strapi, action: Handler): Handler {
  return async (ctx) => {
    try {
      const roles = strapi.service('admin::role') as {
        hasSuperAdminRole(user: unknown): boolean;
      };
      if (!ctx.state.user || !roles.hasSuperAdminRole(ctx.state.user)) throw forbidden();
      await action(ctx);
    } catch (error) {
      const apiError =
        error instanceof ApiError
          ? error
          : error instanceof ZodError
            ? validationError(zodIssuesToDetails(error))
            : null;
      if (!apiError) throw error;
      ctx.status = apiError.status;
      ctx.body = apiError.toBody();
    }
  };
}

/** The two actions, exported apart from their registration so they can be exercised directly. */
export function moderationHandlers(strapi: Core.Strapi): {
  customNames: Handler;
  promote: Handler;
} {
  return {
    customNames: adminAction(strapi, async (ctx) => {
      const query = candidatesQuerySchema.parse(ctx.query);
      ctx.body = { data: await listCandidates(query) };
    }),
    promote: adminAction(strapi, async (ctx) => {
      const input = promoteSchema.parse(requestBody(ctx));
      ctx.body = { data: await promote(input) };
    }),
  };
}

/**
 * Registers the moderation endpoints in Strapi's admin API: they are
 * authenticated with an admin panel session (`POST /admin/login`), never with
 * a user token, and do not exist in the content API.
 *
 *   GET  /despensa/moderation/custom-names?kind=ingredient|unit&minUsers=2&limit=50
 *   POST /despensa/moderation/promote   { kind, name, displayName?, synonyms?, namePlural?, abbreviation? }
 */
export function registerModerationRoutes(strapi: Core.Strapi): void {
  const config = { policies: ['admin::isAuthenticatedAdmin'] };
  const info = { type: 'admin' as const };
  const handlers = moderationHandlers(strapi);

  strapi.server.routes({
    type: 'admin',
    prefix: MODERATION_PREFIX,
    routes: [
      { method: 'GET', path: '/custom-names', handler: handlers.customNames, config, info },
      { method: 'POST', path: '/promote', handler: handlers.promote, config, info },
    ],
  });
}
