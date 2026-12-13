import 'fake-indexeddb/auto';
import { MemoryLocalStore } from '@despensa/shared';
import { DexieLocalStore } from '@/data/local/dexie-store';
import { runLocalStoreExtraContract } from './local-store-extra';

let databases = 0;

runLocalStoreExtraContract('memory', () => new MemoryLocalStore());
// The real web adapter on a spec-compliant in-memory IndexedDB; one database per test.
runLocalStoreExtraContract('dexie (fake-indexeddb)', () => {
  databases += 1;
  return new DexieLocalStore(`despensa-contract-${process.pid}-${databases}`);
});
