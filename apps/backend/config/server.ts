import type { Core } from '@strapi/strapi';
import cronTasks from './cron-tasks';

const config = ({ env }: Core.Config.Shared.ConfigParams): Core.Config.Server => ({
  host: env('HOST', '0.0.0.0'),
  port: env.int('PORT', 1337),
  // Public URL of the API; needed behind a reverse proxy.
  url: env('PUBLIC_URL', ''),
  // Trust X-Forwarded-* only when a reverse proxy sets them: rate limits by IP
  // depend on it.
  proxy: { koa: env.bool('TRUST_PROXY', false) },
  app: {
    keys: env.array('APP_KEYS')!,
  },
  cron: { enabled: true, tasks: cronTasks({ env }) },
  webhooks: {
    populateRelations: env.bool('WEBHOOKS_POPULATE_RELATIONS', false),
  },
});

export default config;
