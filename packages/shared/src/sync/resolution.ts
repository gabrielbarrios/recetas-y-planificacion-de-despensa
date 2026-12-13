import type { LocalStore, TableName } from '../local-store';
import { normalizeName } from '../text';
import type { EntityName, OutboxOperation } from './protocol';
import { ENTITY_TABLES } from './tables';

/** Entities a recipe ingredient points at. */
export type ReferencedEntity = Extract<EntityName, 'ingredient' | 'unit' | 'store'>;

interface ReferenceFields {
  uid: string;
  name: string;
  namePlural?: string;
}

const REFERENCE_FIELDS: Record<ReferencedEntity, ReferenceFields> = {
  ingredient: { uid: 'ingredientUid', name: 'ingredientName' },
  unit: { uid: 'unitUid', name: 'unitName', namePlural: 'unitNamePlural' },
  store: { uid: 'storeUid', name: 'storeName' },
};

export interface ReferenceReplacement {
  entity: ReferencedEntity;
  /** Record that stops existing on this device. */
  fromUid: string;
  /** Record that takes its place. */
  toUid: string;
  /** Names of the replacement, to refresh the copies kept inside local recipes. */
  target: { name: string; namePlural?: string | null };
}

type Row = Record<string, unknown>;

function rewriteIngredients(
  value: unknown,
  replacement: ReferenceReplacement,
  withNames: boolean,
): Row[] | null {
  if (!Array.isArray(value)) return null;
  const fields = REFERENCE_FIELDS[replacement.entity];
  let changed = false;
  const next = (value as Row[]).map((item) => {
    if (!item || item[fields.uid] !== replacement.fromUid) return item;
    changed = true;
    const rewritten: Row = { ...item, [fields.uid]: replacement.toUid };
    if (withNames) {
      rewritten[fields.name] = replacement.target.name;
      if (fields.namePlural) rewritten[fields.namePlural] = replacement.target.namePlural ?? null;
    }
    return rewritten;
  });
  return changed ? next : null;
}

/**
 * Makes everything on the device that points at `fromUid` point at `toUid`:
 * local recipes and queued recipe operations. Then removes the replaced
 * record and whatever was still queued for it. Runs inside the caller's
 * transaction, which must include `recipes`, `outbox` and the entity's table.
 * Returns the ids of the queued recipe operations it rewrote.
 */
export async function replaceReference(
  tx: LocalStore,
  replacement: ReferenceReplacement,
): Promise<string[]> {
  const recipes = await tx.query<Row>('recipes', { includeDeleted: true });
  for (const recipe of recipes) {
    const ingredients = rewriteIngredients(recipe.ingredients, replacement, true);
    if (ingredients) await tx.put('recipes', { ...recipe, ingredients });
  }

  const rewrittenOps: string[] = [];
  const queued = await tx.query<OutboxOperation>('outbox');
  for (const op of queued) {
    if (op.entity === replacement.entity && op.uid === replacement.fromUid) {
      await tx.delete('outbox', op.opId);
      continue;
    }
    if (op.entity !== 'recipe' || op.type !== 'upsert') continue;
    const payload = op.payload as Row | null;
    const ingredients = rewriteIngredients(payload?.ingredients, replacement, false);
    if (!ingredients) continue;
    await tx.put<OutboxOperation>('outbox', { ...op, payload: { ...payload, ingredients } });
    rewrittenOps.push(op.opId);
  }

  await tx.delete(ENTITY_TABLES[replacement.entity], replacement.fromUid);
  return rewrittenOps;
}

/** Entities with a unique name per account, which a recipe ingredient can point at. */
const CATALOG_ENTITIES = ['ingredient', 'unit', 'store'] as const;

/**
 * A custom ingredient, unit or store created on this device was refused with
 * `409 DUPLICATE`: the account already has one with that name (created on
 * another device). Once that one has been downloaded, the local copy is
 * replaced by it and the recipes that were refused for pointing at the local
 * copy go back to the queue. Returns how many operations were queued again.
 */
export async function reconcileDuplicateCustoms(tx: LocalStore): Promise<number> {
  const failed = (
    await tx.query<OutboxOperation>('outbox', { where: { status: 'failed' } })
  ).filter(
    (op) =>
      op.lastErrorCode === 'DUPLICATE' &&
      op.type === 'upsert' &&
      op.baseVersion === 0 &&
      (CATALOG_ENTITIES as readonly string[]).includes(op.entity),
  );
  let requeued = 0;

  for (const op of failed) {
    const entity = op.entity as (typeof CATALOG_ENTITIES)[number];
    const table: TableName = ENTITY_TABLES[entity];
    const local = await tx.get<Row>(table, op.uid);
    if (!local || typeof local.name !== 'string') {
      await tx.delete('outbox', op.opId);
      continue;
    }
    const wanted = normalizeName(local.name);
    const twin = (await tx.query<Row>(table)).find(
      (row) =>
        row.uid !== op.uid &&
        (row.syncState === 'synced' || row.scope === 'global') &&
        typeof row.name === 'string' &&
        normalizeName(row.name) === wanted,
    );
    if (!twin) continue; // not downloaded yet: stays as a failed change

    const rewritten = await replaceReference(tx, {
      entity,
      fromUid: op.uid,
      toUid: String(twin.uid),
      target: {
        name: String(twin.name),
        namePlural: typeof twin.namePlural === 'string' ? twin.namePlural : null,
      },
    });
    for (const opId of rewritten) {
      const recipeOp = await tx.get<OutboxOperation>('outbox', opId);
      if (recipeOp?.status !== 'failed') continue;
      await tx.put<OutboxOperation>('outbox', {
        ...recipeOp,
        status: 'pending',
        attempts: 0,
        lastError: undefined,
        lastErrorCode: undefined,
      });
      requeued += 1;
    }
  }
  return requeued;
}
