import type { Core } from '@strapi/strapi';
import { RECIPE_LIMITS } from '@despensa/shared';

const config = ({ env }: Core.Config.Shared.ConfigParams): Core.Config.Middlewares => [
  'strapi::logger',
  'strapi::errors',
  // Unified error format for /api (docs/API_SPECIFICATION.md §1). It must wrap
  // the body parser and the router, so it goes right after strapi::errors.
  'global::api-format',
  {
    name: 'strapi::security',
    config: {
      frameguard: { action: 'deny' },
      referrerPolicy: { policy: 'no-referrer' },
    },
  },
  {
    name: 'strapi::cors',
    config: {
      // Web origin, plus the Capacitor WebView origin once the Android app exists.
      origin: env.array('CORS_ORIGINS', ['http://localhost:3000']),
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'],
      headers: [
        'Authorization',
        'Content-Type',
        'Accept',
        'Idempotency-Key',
        'x-strapi-refresh-cookie',
      ],
      expose: ['Retry-After'],
      maxAge: env.int('CORS_MAX_AGE_SECONDS', 600),
    },
  },
  'strapi::query',
  {
    name: 'strapi::body',
    config: {
      jsonLimit: env('BODY_JSON_LIMIT', '1mb'),
      formLimit: env('BODY_JSON_LIMIT', '1mb'),
      textLimit: env('BODY_JSON_LIMIT', '1mb'),
      // Largest multipart upload the server reads: a recipe image. Anything
      // bigger is cut off while it arrives and answered with 413.
      formidable: { maxFileSize: RECIPE_LIMITS.imageMaxBytes },
    },
  },
  'strapi::session',
  'strapi::favicon',
  'strapi::public',
];

export default config;
