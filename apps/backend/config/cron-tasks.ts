import type { Core } from '@strapi/strapi';
import { purgeDeleted, type PurgeConfig } from '../src/sync/purge';

/**
 * Scheduled tasks (server.cron.tasks). Every process of the backend runs
 * them; a task that must not run twice at once takes its own lock.
 */
const cronTasks = ({ env }: Core.Config.Shared.ConfigParams) => ({
  /** Removes for good the records deleted longer ago than the retention period. */
  purgeDeleted: {
    async task({ strapi }: { strapi: Core.Strapi }): Promise<void> {
      const { enabled } = strapi.config.get('despensa.purge') as PurgeConfig;
      if (!enabled) return;
      try {
        await purgeDeleted();
      } catch (error) {
        strapi.log.error('Purge of deleted records failed');
        strapi.log.error(error);
      }
    },
    // Same variable and default as `despensa.purge.cron` (config/despensa.ts).
    options: { rule: env('PURGE_CRON', '15 3 * * *') },
  },
});

export default cronTasks;
