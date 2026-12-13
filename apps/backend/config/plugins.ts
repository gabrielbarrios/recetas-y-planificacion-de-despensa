import type { Core } from '@strapi/strapi';
import { RECIPE_LIMITS } from '@despensa/shared';

const DAY_MS = 24 * 60 * 60 * 1000;

const config = ({ env }: Core.Config.Shared.ConfigParams): Core.Config.Plugin => {
  const smtpUser = env('SMTP_USERNAME', '');

  return {
    'users-permissions': {
      config: {
        jwtManagement: 'refresh',
        sessions: {
          // The web client asks for the httpOnly cookie per request with the
          // header `x-strapi-refresh-cookie: httpOnly`; Android gets the
          // refresh token in the body (docs/API_SPECIFICATION.md §2).
          httpOnly: false,
          cookie: {
            secure: env.bool('REFRESH_COOKIE_SECURE', env('NODE_ENV') === 'production'),
            sameSite: env('REFRESH_COOKIE_SAMESITE', 'lax'),
            domain: env('REFRESH_COOKIE_DOMAIN', '') || undefined,
            path: '/',
            // Without maxAge the cookie dies with the browser session.
            maxAge: env.int('REFRESH_COOKIE_MAX_AGE_DAYS', 30) * DAY_MS,
          },
        },
        // No extra fields are accepted on registration.
        register: { allowedFields: [] },
      },
    },
    email: {
      config: {
        provider: 'nodemailer',
        providerOptions: {
          host: env('SMTP_HOST', 'localhost'),
          port: env.int('SMTP_PORT', 1025),
          secure: env.bool('SMTP_SECURE', false),
          ...(smtpUser ? { auth: { user: smtpUser, pass: env('SMTP_PASSWORD', '') } } : {}),
        },
        settings: {
          defaultFrom: env('EMAIL_FROM', 'Despensa <no-reply@despensa.local>'),
          defaultReplyTo: env('EMAIL_REPLY_TO', '') || undefined,
        },
      },
    },
    upload: {
      config: {
        // Same limit as the body parser (config/middlewares.ts).
        sizeLimit: RECIPE_LIMITS.imageMaxBytes,
        security: {
          // Recipe images only (docs/ARCHITECTURE.md §6).
          allowedTypes: ['image/jpeg', 'image/png', 'image/webp'],
          deniedTypes: ['image/svg+xml'],
        },
        // One resized copy besides Strapi's own 245x156 thumbnail: the image
        // recipe cards show (longest side 480 px). The default large, medium
        // and small copies would triple the disk use for nothing.
        breakpoints: { small: 480 },
        // Refuses to decode anything bigger: a tiny file can declare a huge
        // canvas. The client never sends more than 1600 px per side.
        sharp: { limitInputPixels: 40_000_000 },
      },
    },
  };
};

export default config;
