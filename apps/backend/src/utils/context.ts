import type { Core } from '@strapi/strapi';
import { unauthenticated } from './api-error';

/** Koa context as Strapi hands it to middlewares and controllers. */
export type Ctx = Parameters<Core.MiddlewareHandler>[0];
export type Next = Parameters<Core.MiddlewareHandler>[1];

export interface AuthenticatedUser {
  id: number;
  username: string;
  email: string;
}

/**
 * Returns the user resolved from the JWT. The owner of every record comes
 * from here, never from the request body or query.
 */
export function requireUser(ctx: Ctx): AuthenticatedUser {
  const user = ctx.state.user as Partial<AuthenticatedUser> | undefined;
  if (!user || typeof user.id !== 'number') {
    throw unauthenticated();
  }
  return { id: user.id, username: String(user.username), email: String(user.email) };
}

/** Request body as an untyped value; schemas give it a shape. */
export function requestBody(ctx: Ctx): unknown {
  return (ctx.request as { body?: unknown }).body;
}
