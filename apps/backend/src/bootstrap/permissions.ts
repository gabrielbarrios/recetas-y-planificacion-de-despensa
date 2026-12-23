import type { Core } from '@strapi/strapi';
import type { SqlExecutor } from '../sync/sync-state';

const PERMISSION_UID = 'plugin::users-permissions.permission';
const ROLE_UID = 'plugin::users-permissions.role';

/**
 * The only content API actions each role may call. This list is the source of
 * truth: bootstrap makes the database match it on every start, so a fresh
 * database works without touching the admin panel and a permission enabled
 * there by mistake does not survive a restart.
 */
export const ROLE_PERMISSIONS: Record<'public' | 'authenticated', readonly string[]> = {
  public: [
    'plugin::users-permissions.auth.callback', // POST /auth/local
    'plugin::users-permissions.auth.register',
    'plugin::users-permissions.auth.forgotPassword',
    'plugin::users-permissions.auth.resetPassword',
    'plugin::users-permissions.auth.refresh',
    // A recipe shared by link opens without an account (recipes/share.ts).
    'api::shared-recipe.shared-recipe.get',
  ],
  authenticated: [
    'plugin::users-permissions.auth.logout',
    'plugin::users-permissions.auth.changePassword',
    'plugin::users-permissions.user.me',
    'api::store.store.list',
    'api::store.store.put',
    'api::store.store.remove',
    'api::sync.sync.changes',
    'api::sync.sync.status',
    'api::catalog.catalog.get',
    'api::ingredient.ingredient.put',
    'api::ingredient.ingredient.remove',
    'api::measurement-unit.measurement-unit.put',
    'api::measurement-unit.measurement-unit.remove',
    'api::recipe.recipe.public',
    'api::recipe.recipe.get',
    'api::recipe.recipe.put',
    'api::recipe.recipe.remove',
    'api::recipe.recipe.putImage',
    'api::recipe.recipe.removeImage',
    'api::recipe.recipe.copy',
    'api::recipe.recipe.share',
    'api::recipe.recipe.unshare',
    // Also here: a request that carries a token is checked against this role.
    'api::shared-recipe.shared-recipe.get',
    'api::shared-recipe.shared-recipe.copy',
    'api::saved-recipe.saved-recipe.put',
    'api::saved-recipe.saved-recipe.remove',
    'api::saved-recipe.saved-recipe.check',
    'api::pantry-plan.pantry-plan.put',
    'api::pantry-plan.pantry-plan.remove',
    'api::shopping-list.shopping-list.put',
    'api::shopping-list.shopping-list.share',
    'api::shopping-list.shopping-list.unshare',
    'api::shopping-list-item.shopping-list-item.check',
    'api::shared-list.shared-list.index',
    'api::shared-list.shared-list.get',
    'api::shared-list.shared-list.check',
  ],
};

/** Arbitrary constant: serializes bootstrap work when several processes start at once. */
export const BOOTSTRAP_LOCK_KEY = 4_471_001;

export async function syncRolePermissions(strapi: Core.Strapi): Promise<void> {
  await strapi.db.transaction(async ({ trx }: { trx: SqlExecutor }) => {
    await trx.raw('SELECT pg_advisory_xact_lock(?)', [BOOTSTRAP_LOCK_KEY]);

    for (const [roleType, allowed] of Object.entries(ROLE_PERMISSIONS)) {
      const role: { id: number } | null = await strapi.db
        .query(ROLE_UID)
        .findOne({ where: { type: roleType } });
      if (!role) {
        throw new Error(`users-permissions role "${roleType}" not found`);
      }

      const current: { id: number; action: string }[] = await strapi.db
        .query(PERMISSION_UID)
        .findMany({ where: { role: role.id } });

      const seen = new Set<string>();
      for (const permission of current) {
        // Drop anything not listed, and duplicates of what is.
        if (!allowed.includes(permission.action) || seen.has(permission.action)) {
          await strapi.db.query(PERMISSION_UID).delete({ where: { id: permission.id } });
        } else {
          seen.add(permission.action);
        }
      }

      for (const action of allowed) {
        if (!seen.has(action)) {
          await strapi.db.query(PERMISSION_UID).create({ data: { action, role: role.id } });
        }
      }
    }
  });
}
