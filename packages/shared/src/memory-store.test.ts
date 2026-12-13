import { MemoryLocalStore } from './memory-store';
import { runLocalStoreContract } from './testing';

runLocalStoreContract('memory', () => new MemoryLocalStore());
