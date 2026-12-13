import type { ConflictRecord, OutboxOperation } from './protocol';

/**
 * The three ways a change of this device can collide with another device
 * (docs/OFFLINE_STRATEGY.md §7).
 *
 * - `both-edited`: the record was changed here and there.
 * - `edited-here-deleted-there`: changed here, deleted on the other device.
 * - `deleted-here-edited-there`: deleted here, changed on the other device.
 */
export type ConflictKind =
  'both-edited' | 'edited-here-deleted-there' | 'deleted-here-edited-there';

/** What the user can decide about a conflict. Which ones apply depends on its kind. */
export type ConflictChoice =
  /** Send this device's change on top of the server's version (or delete anyway, or restore). */
  | 'keep-mine'
  /** Give this device's change up and take what the server has (or accept the deletion). */
  | 'keep-theirs'
  /** Recipes only: the server's version stays and this device's becomes a new recipe. */
  | 'keep-both';

function field(record: unknown, name: string): unknown {
  return typeof record === 'object' && record !== null
    ? (record as Record<string, unknown>)[name]
    : undefined;
}

/** True when the server's side of the conflict is a deleted record. */
export function isRemoteDeleted(conflict: Pick<ConflictRecord, 'remote'>): boolean {
  const deletedAt = field(conflict.remote, 'deletedAt');
  return typeof deletedAt === 'string' && deletedAt !== '';
}

/** Version the server has, when it said so. */
export function remoteVersionOf(conflict: Pick<ConflictRecord, 'remote'>): number | null {
  const version = field(conflict.remote, 'version');
  return typeof version === 'number' ? version : null;
}

export function classifyConflict(
  op: Pick<OutboxOperation, 'type'>,
  conflict: Pick<ConflictRecord, 'remote'>,
): ConflictKind {
  if (op.type === 'delete') return 'deleted-here-edited-there';
  return isRemoteDeleted(conflict) ? 'edited-here-deleted-there' : 'both-edited';
}

/** Choices offered for a conflict of `kind` on `entity` (OFFLINE_STRATEGY §7). */
export function conflictChoices(kind: ConflictKind, entity: string): ConflictChoice[] {
  if (kind === 'both-edited' && entity === 'recipe') {
    return ['keep-mine', 'keep-theirs', 'keep-both'];
  }
  return ['keep-mine', 'keep-theirs'];
}
