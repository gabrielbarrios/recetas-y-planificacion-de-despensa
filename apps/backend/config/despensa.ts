import type { Core } from '@strapi/strapi';

/**
 * Application settings (strapi.config.get('despensa')). Everything here comes
 * from the environment; see .env.example.
 */
export interface DespensaConfig {
  /** Origin of the web app; password reset links point to it. */
  webUrl: string;
  email: { from: string; replyTo: string };
  rateLimit: {
    auth: { max: number; windowMs: number };
    write: { max: number; windowMs: number };
    upload: { max: number; windowMs: number };
    search: { max: number; windowMs: number };
    sharedRecipe: { max: number; windowMs: number };
  };
  /** Conversion of saved links into copies at every start (src/recipes/migrate-saved.ts). */
  savedRecipesMigration: { enabled: boolean };
  /** Scheduled purge of soft-deleted records (src/sync/purge.ts). */
  purge: {
    enabled: boolean;
    /** Days a deleted record is kept; also how long a device may stay away before a full download. */
    retentionDays: number;
    cron: string;
    batchSize: number;
  };
}

const config = ({ env }: Core.Config.Shared.ConfigParams): DespensaConfig => ({
  webUrl: env('WEB_URL', 'http://localhost:3000').replace(/\/+$/, ''),
  email: {
    from: env('EMAIL_FROM', 'Despensa <no-reply@despensa.local>'),
    replyTo: env('EMAIL_REPLY_TO', ''),
  },
  rateLimit: {
    // Login, register, forgot and reset password: per IP and route.
    auth: {
      max: env.int('AUTH_RATE_LIMIT_MAX', 10),
      windowMs: env.int('AUTH_RATE_LIMIT_WINDOW_MINUTES', 15) * 60 * 1000,
    },
    // Synced writes (PUT/DELETE of resources): per user.
    write: {
      max: env.int('WRITE_RATE_LIMIT_MAX', 300),
      windowMs: env.int('WRITE_RATE_LIMIT_WINDOW_SECONDS', 60) * 1000,
    },
    // Recipe image uploads: per user.
    upload: {
      max: env.int('UPLOAD_RATE_LIMIT_MAX', 30),
      windowMs: env.int('UPLOAD_RATE_LIMIT_WINDOW_MINUTES', 60) * 60 * 1000,
    },
    // Public recipe search, the check of saved recipes and reading shared
    // lists: per user, each with its own counter.
    search: {
      max: env.int('SEARCH_RATE_LIMIT_MAX', 60),
      windowMs: env.int('SEARCH_RATE_LIMIT_WINDOW_SECONDS', 60) * 1000,
    },
    // Opening a recipe shared by link (GET /shared-recipes/:token, public):
    // per IP, so it also holds without a session and slows token guessing.
    sharedRecipe: {
      max: env.int('SHARED_RECIPE_RATE_LIMIT_MAX', 60),
      windowMs: env.int('SHARED_RECIPE_RATE_LIMIT_WINDOW_SECONDS', 60) * 1000,
    },
  },
  savedRecipesMigration: {
    enabled: env.bool('SAVED_RECIPES_MIGRATION_ENABLED', true),
  },
  purge: {
    enabled: env.bool('PURGE_ENABLED', true),
    retentionDays: env.int('PURGE_RETENTION_DAYS', 90),
    // Every day at 03:15, server time.
    cron: env('PURGE_CRON', '15 3 * * *'),
    batchSize: env.int('PURGE_BATCH_SIZE', 500),
  },
});

export default config;
