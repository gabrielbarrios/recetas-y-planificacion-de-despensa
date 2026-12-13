import { rm } from 'node:fs/promises';
import type { Core } from '@strapi/strapi';
import { ZodError } from 'zod';
import type { ApiErrorDetail } from '@despensa/shared';
import { RECIPE_LIMITS } from '@despensa/shared';
import {
  ApiError,
  MESSAGES,
  badRequest,
  fileTooLarge,
  forbidden,
  notFound,
  rateLimited,
  unauthenticated,
  validationError,
} from '../utils/api-error';
import type { Ctx, Next } from '../utils/context';
import { zodIssuesToDetails } from '../utils/validate';

const API_PREFIX = '/api';

/** The only route that takes a multipart body (docs/API_SPECIFICATION.md §5). */
const IMAGE_UPLOAD_PATH = /^\/api\/recipes\/[^/]+\/image\/?$/;

const isImageUpload = (ctx: Ctx): boolean =>
  ctx.method === 'PUT' && IMAGE_UPLOAD_PATH.test(ctx.path);

/**
 * Deletes the temporary files the body parser wrote for a multipart request.
 * Strapi only cleans the field named `files`; ours is `file`, and a client
 * may send any other name.
 */
function discardUploadedFiles(ctx: Ctx): void {
  const files = (ctx.request as { files?: Record<string, unknown> }).files;
  if (!files) return;
  for (const entry of Object.values(files).flat()) {
    const filepath = (entry as { filepath?: unknown } | null)?.filepath;
    // Not awaited: the response does not depend on it.
    if (typeof filepath === 'string') void rm(filepath, { force: true }).catch(() => undefined);
  }
}

/** Seconds reported in Retry-After when the limiter that fired does not say. */
const DEFAULT_RETRY_AFTER_SECONDS = 60;

interface StrapiErrorShape {
  status?: unknown;
  name?: unknown;
  message?: unknown;
  details?: unknown;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

/** True when no user or API token was resolved for the request. */
const isAnonymous = (ctx: Ctx): boolean => {
  const auth = ctx.state.auth as { credentials?: unknown } | undefined;
  return !ctx.state.user && !auth?.credentials;
};

/** Field errors of a Strapi (yup) ValidationError, without its English messages. */
function strapiValidationDetails(details: unknown): ApiErrorDetail[] {
  if (!isRecord(details) || !Array.isArray(details.errors)) return [];
  return details.errors.filter(isRecord).map((item) => ({
    path: Array.isArray(item.path) ? item.path.map(String).join('.') : String(item.path ?? ''),
    message: MESSAGES.invalidField,
  }));
}

/**
 * Maps a Strapi error (thrown, or already written to the body by helpers such
 * as ctx.unauthorized()) to the public format. Strapi's messages are English
 * and may describe internals, so they are replaced, never forwarded.
 */
function fromStrapi(ctx: Ctx, status: number, error: StrapiErrorShape): ApiError {
  const name = typeof error.name === 'string' ? error.name : '';

  if (status === 401 || name === 'UnauthorizedError') return unauthenticated();
  if (status === 403 || name === 'ForbiddenError' || name === 'PolicyError') {
    // Without a token Strapi evaluates the public role and answers 403.
    return isAnonymous(ctx) ? unauthenticated() : forbidden();
  }
  // 405/501 come from the router for a known path with another method.
  if (status === 404 || status === 405 || status === 501 || name === 'NotFoundError') {
    return notFound();
  }
  if (status === 413 || name === 'PayloadTooLargeError') {
    // The body parser cut a multipart upload off at its size limit.
    if (error.message === 'FileTooBig') return fileTooLarge(RECIPE_LIMITS.imageMaxBytes);
    return new ApiError(413, 'BAD_REQUEST', MESSAGES.payloadTooLarge);
  }
  if (status === 429 || name === 'RateLimitError') return rateLimited(DEFAULT_RETRY_AFTER_SECONDS);
  if (name === 'ValidationError' || name === 'YupValidationError') {
    return validationError(strapiValidationDetails(error.details));
  }
  if (status >= 400 && status < 500) return badRequest();
  return new ApiError(500, 'INTERNAL_ERROR', MESSAGES.internal);
}

function fromThrown(ctx: Ctx, error: unknown, strapi: Core.Strapi): ApiError {
  if (error instanceof ApiError) return error;
  if (error instanceof ZodError) return validationError(zodIssuesToDetails(error));

  if (isRecord(error)) {
    const name = typeof error.name === 'string' ? error.name : '';
    // Strapi's ApplicationError family carries no status; its name identifies it.
    const strapiNames = [
      'ApplicationError',
      'ValidationError',
      'YupValidationError',
      'PaginationError',
      'NotFoundError',
      'ForbiddenError',
      'UnauthorizedError',
      'RateLimitError',
      'PayloadTooLargeError',
      'PolicyError',
    ];
    if (strapiNames.includes(name)) {
      return fromStrapi(ctx, 400, error);
    }
    // http-errors (body parser, ctx.throw): trust only client-error statuses.
    const status = typeof error.status === 'number' ? error.status : 500;
    if (status >= 400 && status < 500) {
      return fromStrapi(ctx, status, { ...error, name: '' });
    }
  }

  strapi.log.error(error);
  return new ApiError(500, 'INTERNAL_ERROR', MESSAGES.internal);
}

function send(ctx: Ctx, error: ApiError): void {
  for (const [header, value] of Object.entries(error.headers)) {
    ctx.set(header, value);
  }
  ctx.status = error.status;
  ctx.body = error.toBody();
}

/**
 * Gives every /api response the error format of docs/API_SPECIFICATION.md §1.
 * It sits right after strapi::errors, so it sees everything thrown by the
 * body parser, the auth strategies, the rate limiters and the controllers.
 * Admin panel routes are left untouched.
 */
const apiFormat: Core.MiddlewareFactory = (_config, { strapi }) => {
  return async (ctx: Ctx, next: Next) => {
    if (ctx.path !== API_PREFIX && !ctx.path.startsWith(`${API_PREFIX}/`)) {
      return next();
    }

    // Multipart bodies are written to disk by the body parser before any
    // route or authentication runs, so they are refused everywhere except on
    // the one route that takes a file.
    if (ctx.is('multipart/*') && !isImageUpload(ctx)) {
      send(ctx, badRequest());
      return;
    }

    try {
      await next();
    } catch (error) {
      send(ctx, fromThrown(ctx, error, strapi));
      return;
    } finally {
      discardUploadedFiles(ctx);
    }

    if (ctx.status < 400) return;

    const body: unknown = ctx.body;
    if (isRecord(body) && isRecord(body.error) && typeof body.error.code === 'string') {
      return; // Already in the public format.
    }
    const strapiError = isRecord(body) && isRecord(body.error) ? body.error : {};
    send(ctx, fromStrapi(ctx, ctx.status, strapiError));
  };
};

export default apiFormat;
