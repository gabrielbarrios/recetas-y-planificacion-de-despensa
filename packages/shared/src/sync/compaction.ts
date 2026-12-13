import type { OutboxOperation } from './protocol';

export type CompactionResult =
  | { action: 'append'; op: OutboxOperation }
  | { action: 'replace'; replacedOpId: string; op: OutboxOperation }
  | { action: 'cancel'; replacedOpId: string };

/**
 * Decides how a new operation combines with the queued one for the same record
 * (docs/OFFLINE_STRATEGY.md §4, "Compactación").
 *
 * - No queued op, or the queued one is being sent, or it was sent before and
 *   its outcome is unknown (pending with attempts > 0): append. Such an
 *   operation may have reached the server even if its response was lost, so it
 *   has to be replayed with its own opId before anything newer; replacing it
 *   would turn the user's next edit into a false version conflict. Operations
 *   the server rejected (failed, conflict) were not applied and can be replaced.
 * - Otherwise the new op replaces the queued one and keeps its baseVersion.
 * - Creating and then deleting a record that never reached the server cancels both.
 */
export function compactOperation(
  queued: OutboxOperation | undefined,
  incoming: OutboxOperation,
): CompactionResult {
  if (
    !queued ||
    queued.status === 'sending' ||
    (queued.status === 'pending' && queued.attempts > 0) ||
    queued.type === 'image' ||
    incoming.type === 'image'
  ) {
    return { action: 'append', op: incoming };
  }
  if (incoming.type === 'delete' && queued.type === 'upsert' && queued.baseVersion === 0) {
    return { action: 'cancel', replacedOpId: queued.opId };
  }
  return {
    action: 'replace',
    replacedOpId: queued.opId,
    op: { ...incoming, baseVersion: queued.baseVersion, createdAt: queued.createdAt },
  };
}

/** Changes to apply to the outbox, in one local transaction, to enqueue an operation. */
export interface EnqueuePlan {
  /** Operation ids to remove from the outbox (and their conflict records, if any). */
  remove: string[];
  /** Operation to insert; absent when the new operation cancelled out a queued one. */
  put?: OutboxOperation;
}

/**
 * Plans how `incoming` enters the queue given every operation already queued
 * for the same record (any status, any order).
 *
 * Only the newest queued operation can be compacted. A create+delete pair is
 * cancelled only when nothing older for that record is still queued: if an
 * earlier operation may already have created the record on the server, the
 * delete has to be sent.
 */
export function planEnqueue(
  queuedForRecord: readonly OutboxOperation[],
  incoming: OutboxOperation,
): EnqueuePlan {
  const data = queuedForRecord
    .filter((op) => op.type !== 'image')
    .slice()
    .sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0));
  const newest = data.at(-1);
  const result = compactOperation(newest, incoming);

  if (result.action === 'append') return { remove: [], put: result.op };
  if (result.action === 'replace') return { remove: [result.replacedOpId], put: result.op };

  // cancel
  if (data.length > 1 && newest) {
    return {
      remove: [newest.opId],
      put: { ...incoming, baseVersion: newest.baseVersion, createdAt: newest.createdAt },
    };
  }
  return { remove: [result.replacedOpId] };
}

/**
 * Plans how an image operation enters the queue. Only the newest picture
 * matters: image operations for the same record that were never sent (or
 * that the server rejected) are dropped. One that is being sent, or whose
 * outcome is unknown, stays and the new one goes after it.
 */
export function planImageEnqueue(
  queuedForRecord: readonly OutboxOperation[],
  incoming: OutboxOperation,
): Required<EnqueuePlan> {
  const remove = queuedForRecord
    .filter((op) => op.type === 'image' && op.entity === incoming.entity)
    .filter((op) => op.status === 'failed' || (op.status === 'pending' && op.attempts === 0))
    .map((op) => op.opId);
  return { remove, put: incoming };
}
