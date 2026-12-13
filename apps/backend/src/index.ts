import type { Core } from '@strapi/strapi';
import { z } from 'zod';
import { ensureIndexes } from './bootstrap/indexes';
import { syncRolePermissions } from './bootstrap/permissions';
import { removeUnusedPluginRoutes } from './bootstrap/plugin-routes';
import { syncAuthSettings, syncUploadSettings } from './bootstrap/settings';
import { seedCatalog } from './catalog/seed';
import { registerModerationRoutes } from './moderation/routes';

export default {
  /** Runs before Strapi mounts the routes. */
  register({ strapi }: { strapi: Core.Strapi }) {
    // Fallback language for validation messages that a schema does not word
    // itself: API messages are always in Spanish.
    z.config(z.locales.es());

    removeUnusedPluginRoutes(strapi);
    registerModerationRoutes(strapi);
  },

  /**
   * Runs after Strapi synced the schema and the plugins bootstrapped, so the
   * tables and the default roles exist. Everything here is idempotent: a
   * fresh database ends up fully working without any step in the admin panel.
   */
  async bootstrap({ strapi }: { strapi: Core.Strapi }) {
    await ensureIndexes(strapi);
    await seedCatalog(strapi);
    await syncAuthSettings(strapi);
    await syncUploadSettings(strapi);
    await syncRolePermissions(strapi);
  },
};
