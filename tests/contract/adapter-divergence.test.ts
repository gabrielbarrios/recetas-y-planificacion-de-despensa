import 'fake-indexeddb/auto';
import { MemoryLocalStore, type LocalStore } from '@despensa/shared';
import { describe, expect, it } from 'vitest';
import { DexieLocalStore } from '@/data/local/dexie-store';

// Cases where the two adapters disagree. A unit test written on the memory adapter must not pass
// for behaviour the Dexie adapter (the one users run) does not have, and vice versa.
const row = (uid: string) => ({ uid, name: uid, syncState: 'synced', deletedAt: null });
const uids = async (store: LocalStore) =>
  (await store.query<{ uid: string }>('stores')).map((r) => r.uid).sort();
let n = 0;
const dexie = () => new DexieLocalStore(`despensa-divergence-${process.pid}-${(n += 1)}`);

describe('adapter divergences (BUG-011)', () => {
  // BUG-011a: MemoryLocalStore keeps the writes of a nested transaction that threw.
  it('memory: a nested transaction that throws leaves no writes behind', async () => {
    const store = new MemoryLocalStore();
    await store.transaction(['stores'], async (tx) => {
      await tx
        .transaction(['stores'], async (inner) => {
          await inner.put('stores', row('inner'));
          throw new Error('boom');
        })
        .catch(() => undefined);
    });
    expect(await uids(store)).toEqual([]);
  });

  it('dexie: a nested transaction that throws leaves no writes behind', async () => {
    const store = dexie();
    await store
      .transaction(['stores'], async (tx) => {
        await tx
          .transaction(['stores'], async (inner) => {
            await inner.put('stores', row('inner'));
            throw new Error('boom');
          })
          .catch(() => undefined);
      })
      .catch(() => undefined);
    expect(await uids(store)).toEqual([]);
  });

  // BUG-011b: awaiting a non-IndexedDB task inside a Dexie transaction commits the first half
  // and rejects the second: the "transaction" is no longer atomic. Memory hides the problem.
  it('dexie: a transaction that awaits a timer stays all-or-nothing', async () => {
    const store = dexie();
    await store
      .transaction(['stores'], async (tx) => {
        await tx.put('stores', row('before'));
        await new Promise((resolve) => setTimeout(resolve, 20));
        await tx.put('stores', row('after'));
      })
      .catch(() => undefined);
    expect(['', 'after,before']).toContain((await uids(store)).join(','));
  });

  it('memory: a transaction that awaits a timer stays all-or-nothing', async () => {
    const store = new MemoryLocalStore();
    await store.transaction(['stores'], async (tx) => {
      await tx.put('stores', row('before'));
      await new Promise((resolve) => setTimeout(resolve, 20));
      await tx.put('stores', row('after'));
    });
    expect(await uids(store)).toEqual(['after', 'before']);
  });

  // BUG-011c: using the root store inside a transaction callback deadlocks on memory while Dexie
  // joins the running transaction.
  it('memory: reading through the root store inside a transaction does not hang', async () => {
    const store = new MemoryLocalStore();
    let outcome = 'pending';
    await store.transaction(['stores'], async (tx) => {
      await tx.put('stores', row('in'));
      outcome = await Promise.race([
        store.get('stores', 'in').then(() => 'answered'),
        new Promise<string>((resolve) => setTimeout(() => resolve('hung'), 300)),
      ]);
    });
    expect(outcome).toBe('answered');
  });
});
