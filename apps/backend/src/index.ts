import type { Core } from '@strapi/strapi';
import type { DespensaConfig } from '../config/despensa';
import { z } from 'zod';
import { ensureIndexes } from './bootstrap/indexes';
import { syncRolePermissions } from './bootstrap/permissions';
import { removeUnusedPluginRoutes } from './bootstrap/plugin-routes';
import { syncAuthSettings, syncUploadSettings } from './bootstrap/settings';
import { seedCatalog } from './catalog/seed';
import { registerModerationRoutes } from './moderation/routes';
import { migrateSavedRecipes } from './recipes/migrate-saved';

/**
 * How long the start waits for the conversion of saved links into copies
 * before it lets the server listen; whatever is left goes on in the
 * background (the links keep working meanwhile).
 */
const SAVED_RECIPES_MIGRATION_BUDGET_MS = 60_000;

async function convertSavedRecipes(strapi: Core.Strapi): Promise<void> {
  const { enabled } = strapi.config.get<DespensaConfig>('despensa').savedRecipesMigration;
  if (!enabled) return;
  try {
    const result = await migrateSavedRecipes({ budgetMs: SAVED_RECIPES_MIGRATION_BUDGET_MS });
    if (result.done || result.skipped) return;
    strapi.log.info('Saved recipes: the conversion into copies goes on in the background');
    void migrateSavedRecipes().catch((error: unknown) => {
      strapi.log.error('Conversion of saved recipes into copies failed');
      strapi.log.error(error);
    });
  } catch (error) {
    // Never keeps the server from starting: the next start tries again.
    strapi.log.error('Conversion of saved recipes into copies failed');
    strapi.log.error(error);
  }
}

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
    // Data migration of copies (docs/DATABASE.md §6): idempotent, every start.
    await convertSavedRecipes(strapi);
  },
};
