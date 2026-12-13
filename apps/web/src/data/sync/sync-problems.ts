import {
  ENTITY_TABLES,
  type EntityName,
  type LocalStore,
  type OutboxOperation,
  type Unsubscribe,
} from '@despensa/shared';

/** A change that did not reach the server and needs the user: refused, or collided. */
export interface SyncProblem {
  opId: string;
  entity: EntityName;
  uid: string;
  /** What was being done to the record. */
  action: 'save' | 'delete' | 'image';
  status: 'failed' | 'conflict';
  /** The server's explanation, when it gave one. */
  message: string | null;
  code: string | null;
  /** Name of the record on this device; null when it no longer exists here. */
  recordName: string | null;
}

const ACTIONS: Record<OutboxOperation['type'], SyncProblem['action']> = {
  upsert: 'save',
  delete: 'delete',
  image: 'image',
};

/** Live list of the queued changes that are stuck, oldest first. */
export function observeSyncProblems(
  store: LocalStore,
  onChange: (problems: SyncProblem[]) => void,
): Unsubscribe {
  let active = true;
  let round = 0;
  const unsubscribe = store.observe<OutboxOperation>('outbox', { orderBy: 'createdAt' }, (ops) => {
    const stuck = ops.filter((op) => op.status === 'failed' || op.status === 'conflict');
    const current = (round += 1);
    void Promise.all(
      stuck.map(async (op): Promise<SyncProblem> => {
        const row = await store
          .get<{ uid: string; name?: unknown }>(ENTITY_TABLES[op.entity], op.uid)
          .catch(() => undefined);
        const name = row?.name;
        return {
          opId: op.opId,
          entity: op.entity,
          uid: op.uid,
          action: ACTIONS[op.type],
          status: op.status === 'conflict' ? 'conflict' : 'failed',
          message: op.lastError ?? null,
          code: op.lastErrorCode ?? null,
          recordName: typeof name === 'string' ? name : null,
        };
      }),
    ).then((problems) => {
      // A newer emission may have overtaken this one while it looked names up.
      if (active && current === round) onChange(problems);
    });
  });
  return () => {
    active = false;
    unsubscribe();
  };
}
