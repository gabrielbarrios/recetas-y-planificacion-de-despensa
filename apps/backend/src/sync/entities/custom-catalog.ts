import type { z } from 'zod';
import type { EntityName, SyncedResource } from '@despensa/shared';
import { normalizeName } from '@despensa/shared';
import {
  RECIPES_TABLE,
  RECIPE_COMPONENTS_TABLE,
  RECIPE_INGREDIENTS_TABLE,
} from '../../catalog/models';
import { duplicate, inUse } from '../../utils/api-error';
import type { SyncedEntity, SyncedRow } from '../synced-resource';
import { OWNER_COLUMN } from '../tables';

interface CustomCatalogOptions<TSchema extends z.ZodType, TRecord extends SyncedResource> {
  entity: EntityName;
  contentType: string;
  table: string;
  dataSchema: TSchema;
  /** Column of the recipe ingredient component that points at this catalog. */
  recipeColumn: 'ingredient_id' | 'unit_id';
  messages: { duplicate: string; inUse: string };
  /** Global entry (as GET /catalog returns it) that `name` refers to, if any. */
  findGlobal(name: string): Promise<{ uid: string } | null>;
  /** Attributes besides name, nameNormalized and scope. */
  attributes(data: z.output<TSchema>): Record<string, unknown>;
  serialize(row: SyncedRow): TRecord;
}

/** Unique partial index (owner_id, name_normalized) of the user's live custom rows. */
export const customNameIndex = (table: string) => `${table}_owner_name_custom_uq`;

/** uid of the global entry a custom row was merged into by moderation, if any. */
export const mergedIntoUid = (row: SyncedRow): string | null => {
  const target = row.mergedInto as { uid?: unknown } | null | undefined;
  return typeof target?.uid === 'string' ? target.uid : null;
};

/**
 * Custom ingredients and custom units follow the same rules
 * (docs/API_SPECIFICATION.md §3): this builds the synced entity for one of
 * the two catalogs.
 *
 * - A name that the global catalog already has is never stored: the write is
 *   answered with the global entry and nothing changes.
 * - A user cannot have two live custom entries with the same normalized name.
 * - An entry used by a live recipe of the user cannot be deleted.
 */
export function customCatalogEntity<TSchema extends z.ZodType, TRecord extends SyncedResource>(
  options: CustomCatalogOptions<TSchema, TRecord>,
): SyncedEntity<TSchema, TRecord> {
  const { contentType, table, messages } = options;
  const nameOf = (data: z.output<TSchema>) => String((data as { name: unknown }).name);

  const duplicateName = (existingUid?: string) =>
    duplicate(messages.duplicate, [
      { path: 'name', message: messages.duplicate, ...(existingUid ? { existingUid } : {}) },
    ]);

  return {
    entity: options.entity,
    contentType,
    dataSchema: options.dataSchema,
    populate: { mergedInto: { select: ['uid'] } },

    toAttributes(data) {
      return {
        ...options.attributes(data),
        name: nameOf(data),
        nameNormalized: normalizeName(nameOf(data)),
        scope: 'custom',
      };
    },

    serialize: options.serialize,

    async resolve({ data }) {
      const global = await options.findGlobal(nameOf(data));
      return global
        ? { record: global, meta: { resolvedTo: 'global', globalUid: global.uid } }
        : null;
    },

    async beforeWrite({ ownerId, uid, data }) {
      const clash: { uid: string } | null = await strapi.db.query(contentType).findOne({
        select: ['uid'],
        where: {
          scope: 'custom',
          owner: { id: ownerId },
          nameNormalized: normalizeName(nameOf(data)),
          deletedAt: { $null: true },
          uid: { $ne: uid },
        },
      });
      if (clash) throw duplicateName(clash.uid);
    },

    async beforeDelete({ trx, ownerId, row }) {
      // Identifiers are constants of the code base, never user input.
      const used = await trx.raw(
        `SELECT 1 FROM ${RECIPES_TABLE} r
           JOIN ${RECIPE_COMPONENTS_TABLE} c ON c.entity_id = r.id AND c.field = 'ingredients'
           JOIN ${RECIPE_INGREDIENTS_TABLE} i ON i.id = c.cmp_id
          WHERE r.${OWNER_COLUMN} = ? AND r.deleted_at IS NULL AND i.${options.recipeColumn} = ?
          LIMIT 1`,
        [ownerId, row.id],
      );
      if (used.rows.length > 0) throw inUse(messages.inUse);
    },

    // Backstop for the duplicate rule, enforced by the database.
    translateConstraint(constraint) {
      return constraint === customNameIndex(table) ? duplicateName() : null;
    },
  };
}
