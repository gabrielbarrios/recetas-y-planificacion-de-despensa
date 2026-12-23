import type { DespensaConfig } from '../../config/despensa';
import type { Ctx, Next } from './context';
import { createRateLimiter } from './rate-limit';

type Handler = (ctx: Ctx, next: Next) => Promise<unknown>;

/** Builds the limiter on first use, once strapi.config is loaded. */
function lazy(build: (config: DespensaConfig['rateLimit']) => Handler): Handler {
  let handler: Handler | undefined;
  return (ctx, next) => {
    handler ??= build(strapi.config.get<DespensaConfig>('despensa').rateLimit);
    return handler(ctx, next);
  };
}

const userKey = (ctx: Ctx): string =>
  `user:${String((ctx.state.user as { id?: number } | undefined)?.id ?? ctx.request.ip)}`;

/** Login, register, forgot and reset password: per IP and route. */
export const authRateLimit = lazy(({ auth }) =>
  createRateLimiter({
    max: auth.max,
    windowMs: auth.windowMs,
    key: (ctx) => `${ctx.path.toLowerCase().replace(/\/+$/, '')}|${ctx.request.ip}`,
  }),
);

/** Synced writes: per user (docs/API_SPECIFICATION.md §10). */
export const writeRateLimit = lazy(({ write }) =>
  createRateLimiter({
    max: write.max,
    windowMs: write.windowMs,
    key: userKey,
  }),
);

/** Recipe image uploads: per user (docs/API_SPECIFICATION.md §10). */
export const uploadRateLimit = lazy(({ upload }) =>
  createRateLimiter({ max: upload.max, windowMs: upload.windowMs, key: userKey }),
);

/** GET /recipes/public: per user (docs/API_SPECIFICATION.md §10). */
export const searchRateLimit = lazy(({ search }) =>
  createRateLimiter({ max: search.max, windowMs: search.windowMs, key: userKey }),
);

/** POST /saved-recipes/check: same limit as the search, counted apart. */
export const savedCheckRateLimit = lazy(({ search }) =>
  createRateLimiter({ max: search.max, windowMs: search.windowMs, key: userKey }),
);

/** GET /shared-recipes/:token (public): per IP, signed in or not. */
export const sharedRecipeRateLimit = lazy(({ sharedRecipe }) =>
  createRateLimiter({
    max: sharedRecipe.max,
    windowMs: sharedRecipe.windowMs,
    key: (ctx) => `ip:${ctx.request.ip}`,
  }),
);

/** GET /shared-lists and GET /shared-lists/:token: same limit as the search, counted apart. */
export const sharedListRateLimit = lazy(({ search }) =>
  createRateLimiter({ max: search.max, windowMs: search.windowMs, key: userKey }),
);
