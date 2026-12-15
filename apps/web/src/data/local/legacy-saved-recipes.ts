import { META_KEYS, type LocalStore, type OutboxOperation, type TableName } from '@despensa/shared';

const TABLES: TableName[] = ['savedRecipes', 'savedRecipeCopies', 'outbox', 'conflicts', 'meta'];

/**
 * Saved recipes are gone: saving someone else's recipe now makes a copy of
 * one's own, and the server turned the old saved ones into copies that reach
 * the device through the feed. What a device kept of the old model leaves it
 * here: the links, the copies of other people's recipes, the queued saves and
 * removals (with their conflicts) and the pending notices. The `saved-recipe`
 * deletions the feed still delivers then find nothing to delete.
 *
 * Idempotent and cheap on a device that never had any. Returns how many rows
 * it removed.
 */
export async function purgeLegacySavedRecipes(store: LocalStore): Promise<number> {
  return store.transaction(TABLES, async (tx) => {
    let removed = 0;
    for (const table of ['savedRecipes', 'savedRecipeCopies'] as const) {
      const rows = await tx.query<{ uid: string }>(table, { includeDeleted: true });
      for (const row of rows) await tx.delete(table, row.uid);
      removed += rows.length;
    }
    const queued = await tx.query<OutboxOperation>('outbox', { where: { entity: 'saved-recipe' } });
    for (const op of queued) {
      await tx.delete('outbox', op.opId);
      await tx.delete('conflicts', op.opId);
    }
    removed += queued.length;
    if (await tx.get('meta', META_KEYS.savedUnavailable)) {
      await tx.delete('meta', META_KEYS.savedUnavailable);
      removed += 1;
    }
    return removed;
  });
}
