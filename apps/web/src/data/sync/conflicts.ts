import {
  ENTITY_TABLES,
  RECIPE_LIMITS,
  SYNC_TABLES,
  classifyConflict,
  conflictChoices,
  remoteVersionOf,
  type ConflictChoice,
  type ConflictKind,
  type ConflictRecord,
  type EntityName,
  type ImageOperationPayload,
  type LocalImage,
  type LocalStore,
  type LocalSyncState,
  type OutboxOperation,
  type SyncEngine,
  type TableName,
  type Unsubscribe,
} from '@despensa/shared';
import type { RecipeData } from '@despensa/types';
import type { LocalPlan } from '../local/records';
import type { PlansRepository } from '../repositories/plans-repository';
import type { RecipesRepository } from '../repositories/recipes-repository';
import { localClock } from '../repositories/synced-repository';
import {
  removeShoppingListOfPlan,
  type ShoppingListsRepository,
} from '../repositories/shopping-lists-repository';

/** A change of this device that collided with another device, ready to be shown. */
export interface SyncConflict {
  opId: string;
  entity: EntityName;
  uid: string;
  kind: ConflictKind;
  /** What the user may decide, in the order it is offered. */
  choices: ConflictChoice[];
  /** This device's version (for a deletion: the record as it was before deleting it). */
  local: unknown;
  /** The other device's version; null when the server did not say. */
  remote: unknown | null;
  detectedAt: string;
}

/** The conflict was resolved meanwhile (another tab, a newer edit) or never existed. */
export class ConflictNotFoundError extends Error {
  override readonly name = 'ConflictNotFoundError';
}

/** The choice does not apply to this kind of conflict. */
export class ConflictChoiceError extends Error {
  override readonly name = 'ConflictChoiceError';
}

interface QueuedRow {
  uid: string;
  version: number;
  updatedAt: string;
  deletedAt: string | null;
  syncState: LocalSyncState;
  [key: string]: unknown;
}

/** Shopping lists settle their conflicts on their own; they are never shown. */
const HIDDEN: ReadonlySet<EntityName> = new Set(['shopping-list', 'shopping-list-item']);

async function readConflicts(store: LocalStore): Promise<SyncConflict[]> {
  const [conflicts, ops] = await Promise.all([
    store.query<ConflictRecord>('conflicts', { orderBy: 'detectedAt' }),
    store.query<OutboxOperation>('outbox'),
  ]);
  const byId = new Map(ops.map((op) => [op.opId, op]));
  const result: SyncConflict[] = [];
  for (const conflict of conflicts) {
    const op = byId.get(conflict.opId);
    if (!op || op.status !== 'conflict' || HIDDEN.has(conflict.entity)) continue;
    const kind = classifyConflict(op, conflict);
    result.push({
      opId: conflict.opId,
      entity: conflict.entity,
      uid: conflict.uid,
      kind,
      choices: conflictChoices(kind, conflict.entity),
      local: conflict.local,
      remote: conflict.remote,
      detectedAt: conflict.detectedAt,
    });
  }
  return result;
}

/** Live list of the conflicts waiting for the user, oldest first. */
export function observeConflicts(
  store: LocalStore,
  onChange: (conflicts: SyncConflict[]) => void,
): Unsubscribe {
  let active = true;
  let round = 0;
  const emit = () => {
    const current = (round += 1);
    void readConflicts(store)
      .then((conflicts) => {
        if (active && current === round) onChange(conflicts);
      })
      .catch(() => undefined);
  };
  const stops = [
    store.observe('conflicts', {}, emit),
    // The remote side of a conflict is refreshed by the feed without touching the outbox.
    store.observe<OutboxOperation>('outbox', { where: { status: 'conflict' } }, emit),
  ];
  return () => {
    active = false;
    for (const stop of stops) stop();
  };
}

export interface ConflictResolverOptions {
  store: LocalStore;
  engine: Pick<SyncEngine, 'requestFullResync'>;
  recipes: RecipesRepository;
  plans: PlansRepository;
  shoppingLists: ShoppingListsRepository;
  /** Called after a resolution is committed, so the sync cycle picks it up. */
  onLocalChange?: () => void;
  newId?: () => string;
  now?: () => string;
}

/** Name of the recipe kept as a new copy: "Guacamole (copia)", within the length limit. */
export function copyName(name: string): string {
  const suffix = ' (copia)';
  return `${name.slice(0, RECIPE_LIMITS.nameMax - suffix.length).trimEnd()}${suffix}`;
}

/**
 * Applies what the user decided about a conflict (OFFLINE_STRATEGY §7). Each
 * resolution is one local transaction: either the queue, the conflict and the
 * record all change, or nothing does. Nothing touches the network here; the
 * next sync cycle sends what was queued.
 *
 * | Kind                        | keep-mine                               | keep-theirs               |
 * |-----------------------------|-----------------------------------------|---------------------------|
 * | both-edited                 | resend on top of the server's version   | take the server's record  |
 * | edited-here-deleted-there   | restore: my content as a new record     | accept the deletion       |
 * | deleted-here-edited-there   | delete anyway, on the server's version  | keep the server's record  |
 *
 * `keep-both` (recipes edited on two devices): the server's record stays and
 * this device's content becomes a new recipe.
 *
 * The server never revives a deleted record (API_SPECIFICATION §1: any write
 * to it answers 409), which is why restoring creates a record with a new uid.
 */
export class ConflictResolver {
  private readonly store: LocalStore;
  private readonly newId: () => string;
  private readonly now: () => string;

  constructor(private readonly options: ConflictResolverOptions) {
    this.store = options.store;
    this.newId = options.newId ?? (() => crypto.randomUUID());
    this.now = options.now ?? localClock;
  }

  list(): Promise<SyncConflict[]> {
    return readConflicts(this.store);
  }

  observe(onChange: (conflicts: SyncConflict[]) => void): Unsubscribe {
    return observeConflicts(this.store, onChange);
  }

  private get tables(): TableName[] {
    return [
      ...new Set<TableName>([
        ...SYNC_TABLES,
        ...this.options.recipes.tables,
        ...this.options.plans.tables,
      ]),
    ];
  }

  async resolve(opId: string, choice: ConflictChoice): Promise<void> {
    const needsDownload = await this.store.transaction(this.tables, async (tx) => {
      const op = await tx.get<OutboxOperation>('outbox', opId);
      const conflict = await tx.get<ConflictRecord>('conflicts', opId);
      if (!op || !conflict || op.status !== 'conflict') throw new ConflictNotFoundError(opId);
      const kind = classifyConflict(op, conflict);
      if (!conflictChoices(kind, op.entity).includes(choice)) {
        throw new ConflictChoiceError(`"${choice}" does not apply to a ${kind} conflict.`);
      }

      await tx.delete('conflicts', opId);
      if (choice === 'keep-both') return this.keepBoth(tx, op, conflict);
      if (choice === 'keep-mine') {
        if (kind === 'edited-here-deleted-there') return this.restore(tx, op);
        return this.resend(tx, op, conflict);
      }
      if (kind === 'edited-here-deleted-there') return this.acceptDeletion(tx, op);
      return this.takeRemote(tx, op, conflict, kind);
    });
    if (needsDownload) await this.options.engine.requestFullResync();
    this.options.onLocalChange?.();
  }

  // ---------------------------------------------------------------------------

  /** "Conservar la mía" and "Eliminar de todos modos": same change, on the server's version. */
  private async resend(
    tx: LocalStore,
    op: OutboxOperation,
    conflict: ConflictRecord,
  ): Promise<boolean> {
    const table = ENTITY_TABLES[op.entity];
    // Unknown server version: sent as it was; the answer will bring the version.
    const baseVersion = remoteVersionOf(conflict) ?? op.baseVersion;
    await tx.delete('outbox', op.opId);
    await tx.put<OutboxOperation>('outbox', {
      ...op,
      // A new key: the server must not take it for a repetition of anything.
      opId: this.newId(),
      baseVersion,
      status: 'pending',
      attempts: 0,
      lastError: undefined,
      lastErrorCode: undefined,
    });
    const row = await tx.get<QueuedRow>(table, op.uid);
    if (row) await tx.put(table, { ...row, version: baseVersion, syncState: 'pending' });
    return false;
  }

  /** "Restaurar con mis cambios": the record is gone there, so mine becomes a new one. */
  private async restore(tx: LocalStore, op: OutboxOperation): Promise<boolean> {
    const table = ENTITY_TABLES[op.entity];
    const row = await tx.get<QueuedRow>(table, op.uid);
    await tx.delete('outbox', op.opId);
    if (!row) return false;

    const uid = this.newId();
    const createdAt = this.now();
    await tx.delete(table, op.uid);
    const restored: QueuedRow = {
      ...row,
      uid,
      version: 0,
      updatedAt: createdAt,
      deletedAt: null,
      syncState: 'pending',
    };
    // The picture the server had went away with the deleted recipe.
    if (op.entity === 'recipe') restored.image = null;
    await tx.put(table, restored);
    await tx.put<OutboxOperation>('outbox', {
      opId: this.newId(),
      entity: op.entity,
      uid,
      type: 'upsert',
      baseVersion: 0,
      payload: op.payload,
      createdAt,
      attempts: 0,
      status: 'pending',
    });

    if (op.entity === 'recipe') await this.movePictures(tx, op.uid, uid);
    if (op.entity === 'pantry-plan') {
      // The list of the deleted plan went with it; the new plan gets its own.
      await removeShoppingListOfPlan(tx, op.uid);
      await this.options.shoppingLists.generateWithin(tx, restored as unknown as LocalPlan);
    }
    return false;
  }

  /** "Aceptar la eliminación": the record leaves this device too. */
  private async acceptDeletion(tx: LocalStore, op: OutboxOperation): Promise<boolean> {
    const table = ENTITY_TABLES[op.entity];
    await tx.delete('outbox', op.opId);
    await tx.delete(table, op.uid);
    if (op.entity === 'recipe') await this.dropPictures(tx, op.uid);
    if (op.entity === 'pantry-plan') await removeShoppingListOfPlan(tx, op.uid);
    return false;
  }

  /**
   * "Conservar la del otro dispositivo" and, for a deletion made here,
   * "Conservar": this device's change is given up and the server's record
   * takes the place of the local one. Returns true when it has to be
   * downloaded because the server did not send it with the conflict.
   */
  private async takeRemote(
    tx: LocalStore,
    op: OutboxOperation,
    conflict: ConflictRecord,
    kind: ConflictKind,
  ): Promise<boolean> {
    const table = ENTITY_TABLES[op.entity];
    await tx.delete('outbox', op.opId);
    const remote = conflict.remote as QueuedRow | null;
    const row = await tx.get<QueuedRow>(table, op.uid);

    if (!remote || typeof remote.uid !== 'string' || typeof remote.version !== 'number') {
      // Nothing to put in its place yet: the next download brings it.
      if (row) await tx.put(table, { ...row, deletedAt: null, syncState: 'synced' });
      return true;
    }

    const pictures = (await tx.query<OutboxOperation>('outbox', { where: { uid: op.uid } })).filter(
      (other) => other.entity === op.entity && other.type === 'image',
    );
    await tx.put(table, { ...remote, syncState: pictures.length > 0 ? 'pending' : 'synced' });

    if (op.entity === 'pantry-plan') {
      if (kind === 'deleted-here-edited-there') {
        // Its list was taken off this device with the plan and the server still
        // has it, products and marks included: download it again.
        return true;
      }
      // The list on this device was computed from the version given up.
      await this.options.shoppingLists.generateWithin(tx, remote as unknown as LocalPlan);
    }
    return false;
  }

  /** "Conservar ambas": the server's recipe stays, mine goes on as a new recipe. */
  private async keepBoth(
    tx: LocalStore,
    op: OutboxOperation,
    conflict: ConflictRecord,
  ): Promise<boolean> {
    const mine = op.payload as RecipeData;
    const copy = await this.options.recipes.createWithin(tx, {
      ...mine,
      name: copyName(mine.name),
    });
    // A picture chosen here and not sent yet belongs to this device's version.
    await this.movePictures(tx, op.uid, copy.uid);
    return this.takeRemote(tx, op, conflict, 'both-edited');
  }

  /**
   * Moves the pictures waiting to be uploaded from one recipe to another and
   * drops everything else kept for the first one.
   */
  private async movePictures(tx: LocalStore, fromUid: string, toUid: string): Promise<void> {
    const moved = new Set<string>();
    const queued = (await tx.query<OutboxOperation>('outbox', { where: { uid: fromUid } })).filter(
      (other) => other.entity === 'recipe' && other.type === 'image',
    );
    for (const other of queued) {
      const payload = other.payload as ImageOperationPayload;
      await tx.delete('outbox', other.opId);
      if (payload.action !== 'put') continue;
      moved.add(payload.imageUid);
      await tx.put<OutboxOperation>('outbox', {
        ...other,
        opId: this.newId(),
        uid: toUid,
        // After the creation of the recipe it now belongs to.
        createdAt: this.now(),
        status: 'pending',
        attempts: 0,
        lastError: undefined,
        lastErrorCode: undefined,
      });
    }
    const images = await tx.query<LocalImage>('images', { where: { recipeUid: fromUid } });
    for (const image of images) {
      if (moved.has(image.uid)) {
        await tx.put<LocalImage>('images', { ...image, recipeUid: toUid, status: 'pending' });
      } else {
        await tx.delete('images', image.uid);
      }
    }
    if (moved.size > 0) {
      const target = await tx.get<QueuedRow>('recipes', toUid);
      if (target) await tx.put('recipes', { ...target, syncState: 'pending' });
    }
  }

  private async dropPictures(tx: LocalStore, recipeUid: string): Promise<void> {
    const queued = await tx.query<OutboxOperation>('outbox', { where: { uid: recipeUid } });
    for (const other of queued) {
      if (other.entity === 'recipe') await tx.delete('outbox', other.opId);
    }
    const images = await tx.query<LocalImage>('images', { where: { recipeUid } });
    for (const image of images) await tx.delete('images', image.uid);
  }
}
