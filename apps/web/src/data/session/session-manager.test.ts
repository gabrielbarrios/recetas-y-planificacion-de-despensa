import { INGREDIENT_SEED, META_KEYS, MemoryLocalStore, type LocalStore } from '@despensa/shared';
import type { SessionUser } from '@despensa/types';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createInMemoryLocks,
  type NetworkStatus,
  type Platform,
  type SessionDescriptor,
} from '@/platform';
import { createFakeServer, type FakeServer } from '@/test/fake-server';
import { createAuthApi } from '../api/auth-api';
import { ApiClient } from '../api/client';
import { SessionManager } from './session-manager';

const ANA: SessionUser = { id: 1, username: 'ana', email: 'ana@example.mx' };
const BETO: SessionUser = { id: 2, username: 'beto', email: 'beto@example.mx' };

/** Local databases that survive close(), like IndexedDB does. */
function createDatabases() {
  const databases = new Map<number, MemoryLocalStore>();
  const destroyed: number[] = [];
  const openStore = (userId: number): LocalStore => {
    let database = databases.get(userId);
    if (!database) {
      database = new MemoryLocalStore();
      databases.set(userId, database);
    }
    const target = database;
    // A handle whose close() does not wipe the shared data.
    return {
      get: (table, key) => target.get(table, key),
      query: (table, spec) => target.query(table, spec),
      count: (table, spec) => target.count(table, spec),
      put: (table, record) => target.put(table, record),
      delete: (table, key) => target.delete(table, key),
      transaction: (tables, work) => target.transaction(tables, work),
      observe: (table, spec, onChange) => target.observe(table, spec, onChange),
      close: async () => undefined,
      destroy: async () => {
        databases.delete(userId);
        destroyed.push(userId);
      },
    };
  };
  return {
    databases,
    destroyed,
    openStore,
    deleteStore: async (userId: number) => {
      databases.delete(userId);
      destroyed.push(userId);
    },
  };
}

function setup(options: { descriptor?: SessionDescriptor | null } = {}) {
  const server: FakeServer = createFakeServer();
  let descriptor: SessionDescriptor | null = options.descriptor ?? null;
  let users: Record<string, SessionUser> = { ana: ANA, beto: BETO };

  // Auth endpoints on top of the fake resource server.
  let offline = false;
  server.intercept((call, proceed) => {
    if (offline) throw new TypeError('Failed to fetch');
    if (call.path === '/auth/local') {
      const { identifier, password } = call.body as { identifier: string; password: string };
      const user = users[identifier];
      if (!user || password !== 'secreto123') {
        return new Response(
          JSON.stringify({
            error: {
              status: 401,
              code: 'UNAUTHENTICATED',
              message: 'Usuario o contraseña incorrectos',
            },
          }),
          { status: 401 },
        );
      }
      return new Response(JSON.stringify({ jwt: server.validToken, user }), { status: 200 });
    }
    if (call.path === '/auth/logout')
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    if (call.path === '/sync/status') {
      return new Response(
        JSON.stringify({ data: { lastSeq: 2, catalogVersion: 1, serverTime: 't' } }),
        { status: 200 },
      );
    }
    return proceed();
  });

  const network: NetworkStatus = {
    getSnapshot: () => ({ connected: !offline, serverReachable: true }),
    isOnline: () => !offline,
    subscribe: () => () => undefined,
    reportReachability: () => undefined,
  };
  let pendingSignOut = false;
  const platform: Platform = {
    network,
    lifecycle: { isForeground: () => true, subscribe: () => () => undefined },
    runExclusive: createInMemoryLocks(),
    refreshTokens: {
      mode: 'cookie',
      load: async () => null,
      save: async () => undefined,
      clear: async () => undefined,
    },
    sessionDescriptors: {
      load: () => descriptor,
      save: (next) => {
        descriptor = next;
      },
      clear: () => {
        descriptor = null;
      },
      subscribe: () => () => undefined,
    },
    pendingSignOut: {
      isSet: () => pendingSignOut,
      set: () => {
        pendingSignOut = true;
      },
      clear: () => {
        pendingSignOut = false;
      },
    },
  };

  const local = createDatabases();
  // Assigned below; the client reports expiry to the manager like the real composition root.
  let manager: SessionManager | null = null;
  const api = new ApiClient({
    baseUrl: 'http://api.test/api',
    fetch: server.fetch,
    runExclusive: platform.runExclusive,
    refreshTokens: platform.refreshTokens,
    onSessionExpired: () => manager?.handleSessionExpired(),
  });
  manager = new SessionManager({
    api,
    auth: createAuthApi(api),
    platform,
    openStore: local.openStore,
    deleteStore: local.deleteStore,
  });

  return {
    server,
    api,
    manager,
    local,
    getDescriptor: () => descriptor,
    setOffline: (value: boolean) => {
      offline = value;
    },
    setUsers: (next: Record<string, SessionUser>) => {
      users = next;
    },
  };
}

async function waitForStatus(manager: SessionManager, status: string): Promise<void> {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    if (manager.getState().status === status) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`Session never reached "${status}"; it is "${manager.getState().status}".`);
}

describe('SessionManager', () => {
  describe('bootstrap', () => {
    it('is a guest without asking the server when this device has no session', async () => {
      const { manager, server } = setup();
      await manager.bootstrap();
      expect(manager.getState()).toEqual({ status: 'guest', notice: null });
      expect(server.calls).toHaveLength(0);
    });

    it('renews the token and opens the app when the session is still valid', async () => {
      const { manager, server, local } = setup({ descriptor: { user: ANA, state: 'active' } });
      // The account's data is already on the device.
      await local.openStore(ANA.id).put('meta', { key: META_KEYS.initialSyncDone, value: true });

      await manager.bootstrap();

      expect(manager.getState()).toMatchObject({ status: 'ready', workspace: { user: ANA } });
      expect(server.callsTo('POST', '/auth/refresh')).toHaveLength(1);
    });

    it('opens the app on local data when the server cannot be reached', async () => {
      const { manager, local, setOffline, getDescriptor } = setup({
        descriptor: { user: ANA, state: 'active' },
      });
      await local.openStore(ANA.id).put('meta', { key: META_KEYS.initialSyncDone, value: true });
      await local.openStore(ANA.id).put('stores', { uid: 's1', name: 'Mercado', deletedAt: null });
      setOffline(true);

      await manager.bootstrap();

      const state = manager.getState();
      expect(state.status).toBe('ready');
      if (state.status !== 'ready') return;
      expect(await state.workspace.stores.listByName()).toMatchObject([{ name: 'Mercado' }]);
      expect(getDescriptor()).toEqual({ user: ANA, state: 'active' });
    });

    it('asks to sign in again, WITHOUT deleting local data, when the refresh token is rejected', async () => {
      const { manager, server, local, getDescriptor } = setup({
        descriptor: { user: ANA, state: 'active' },
      });
      await local.openStore(ANA.id).put('outbox', { opId: 'op-1', uid: 's1', status: 'pending' });
      server.rejectRefresh();

      await manager.bootstrap();

      expect(manager.getState()).toEqual({ status: 'guest', notice: 'expired', user: ANA });
      expect(getDescriptor()).toEqual({ user: ANA, state: 'expired' });
      expect(local.destroyed).toEqual([]);
      expect(await local.openStore(ANA.id).count('outbox')).toBe(1);
    });
  });

  describe('sign-in', () => {
    it('downloads the account data with progress before opening the app', async () => {
      const { manager, server, local, getDescriptor } = setup();
      server.remoteUpsert('s1', { name: 'Aurrera', description: null });
      server.remoteUpsert('s2', { name: 'Mercado', description: null });
      await manager.bootstrap();
      const seen: Array<{ status: string; fraction?: number | null }> = [];
      manager.subscribe(() => {
        const state = manager.getState();
        seen.push({
          status: state.status,
          fraction: state.status === 'preparing' ? state.progress.fraction : undefined,
        });
      });

      const result = await manager.signIn({ identifier: 'ana', password: 'secreto123' });

      expect(result).toEqual({ kind: 'signed-in' });
      expect(manager.getState()).toMatchObject({ status: 'ready', workspace: { user: ANA } });
      expect(seen[0]).toEqual({ status: 'preparing', fraction: null });
      expect(seen).toContainEqual({ status: 'preparing', fraction: 1 });
      expect(seen.at(-1)?.status).toBe('ready');
      expect(server.callsTo('GET', '/sync/changes')[0]?.query.get('cursor')).toBe('0');
      expect(await local.openStore(ANA.id).count('stores')).toBe(2);
      // Only public identity is kept on the device: no token anywhere in the descriptor.
      expect(getDescriptor()).toEqual({ user: ANA, state: 'active' });
      expect(JSON.stringify(getDescriptor())).not.toContain('token');
    });

    it('propagates bad credentials and stays a guest', async () => {
      const { manager } = setup();
      await manager.bootstrap();
      await expect(manager.signIn({ identifier: 'ana', password: 'mala' })).rejects.toMatchObject({
        status: 401,
      });
      expect(manager.getState().status).toBe('guest');
    });

    it('stays on the download screen with an error when the first download fails, and can retry', async () => {
      const { manager, server, setOffline } = setup();
      await manager.bootstrap();
      server.remoteUpsert('s1', { name: 'Aurrera', description: null });

      // Login succeeds, then the network drops before the feed is downloaded.
      const signIn = manager.signIn({ identifier: 'ana', password: 'secreto123' });
      setOffline(true);
      await signIn;
      expect(manager.getState()).toMatchObject({ status: 'preparing', error: 'network' });

      setOffline(false);
      await manager.download();
      expect(manager.getState().status).toBe('ready');
    });

    it('reopens the kept database when the same account signs in after its session expired', async () => {
      const { manager, local, getDescriptor } = setup({
        descriptor: { user: ANA, state: 'expired' },
      });
      const database = local.openStore(ANA.id);
      await database.put('meta', { key: META_KEYS.initialSyncDone, value: true });
      await database.put('stores', {
        uid: 's1',
        name: 'Mi tienda sin enviar',
        deletedAt: null,
        syncState: 'pending',
      });
      await manager.bootstrap();
      expect(manager.getState()).toMatchObject({ status: 'guest', notice: 'expired' });

      await manager.signIn({ identifier: 'ana', password: 'secreto123' });

      expect(local.destroyed).toEqual([]);
      const state = manager.getState();
      expect(state.status).toBe('ready');
      if (state.status !== 'ready') return;
      expect(await state.workspace.stores.listByName()).toMatchObject([
        { name: 'Mi tienda sin enviar' },
      ]);
      expect(getDescriptor()?.state).toBe('active');
    });

    it('warns before another account replaces unsent changes, and keeps them if the user cancels', async () => {
      const { manager, local, server, api } = setup({
        descriptor: { user: ANA, state: 'expired' },
      });
      const database = local.openStore(ANA.id);
      await database.put('outbox', { opId: 'op-1', uid: 's1', status: 'pending' });
      await database.put('outbox', { opId: 'op-2', uid: 's2', status: 'failed' });
      await manager.bootstrap();

      const result = await manager.signIn({ identifier: 'beto', password: 'secreto123' });

      expect(result).toEqual({ kind: 'account-conflict', previousUser: ANA, pending: 2 });
      expect(manager.getState().status).toBe('guest');
      expect(local.destroyed).toEqual([]);

      await manager.cancelAccountSwitch();

      expect(server.callsTo('POST', '/auth/logout')).toHaveLength(1);
      expect(api.hasAccessToken()).toBe(false);
      expect(await local.openStore(ANA.id).count('outbox')).toBe(2);
      expect(manager.getState()).toMatchObject({ status: 'guest', notice: 'expired', user: ANA });
    });

    it("deletes the other account's database only after the user confirms", async () => {
      const { manager, local, getDescriptor } = setup({
        descriptor: { user: ANA, state: 'expired' },
      });
      await local.openStore(ANA.id).put('outbox', { opId: 'op-1', uid: 's1', status: 'pending' });
      await manager.bootstrap();
      await manager.signIn({ identifier: 'beto', password: 'secreto123' });

      await manager.confirmAccountSwitch();

      expect(local.destroyed).toEqual([ANA.id]);
      expect(manager.getState()).toMatchObject({ status: 'ready', workspace: { user: BETO } });
      expect(getDescriptor()).toEqual({ user: BETO, state: 'active' });
    });

    it("silently removes another account's database when it has nothing unsent", async () => {
      const { manager, local } = setup({ descriptor: { user: ANA, state: 'expired' } });
      await local
        .openStore(ANA.id)
        .put('stores', { uid: 's1', name: 'Ya sincronizada', deletedAt: null });
      await manager.bootstrap();

      const result = await manager.signIn({ identifier: 'beto', password: 'secreto123' });

      expect(result).toEqual({ kind: 'signed-in' });
      expect(local.destroyed).toEqual([ANA.id]);
      expect(manager.getState()).toMatchObject({ status: 'ready', workspace: { user: BETO } });
    });
  });

  describe('while in use', () => {
    let context: ReturnType<typeof setup>;

    beforeEach(async () => {
      context = setup();
      await context.manager.bootstrap();
      await context.manager.signIn({ identifier: 'ana', password: 'secreto123' });
    });

    it('keeps the database and asks to sign in again when the server revokes the session', async () => {
      const { manager, server, local, getDescriptor } = context;
      const state = manager.getState();
      if (state.status !== 'ready') throw new Error('expected an open session');
      await state.workspace.stores.add({ name: 'Mercado' });
      server.expireAccessToken();
      server.rejectRefresh();

      await state.workspace.sync.requestSync();
      await waitForStatus(manager, 'guest');

      expect(manager.getState()).toEqual({ status: 'guest', notice: 'expired', user: ANA });
      expect(getDescriptor()).toEqual({ user: ANA, state: 'expired' });
      expect(local.destroyed).toEqual([]);
      expect(await local.openStore(ANA.id).count('outbox')).toBe(1);
    });

    it('sends the changes kept from a revoked session once the same account signs in again', async () => {
      const { manager, server, local } = context;
      const state = manager.getState();
      if (state.status !== 'ready') throw new Error('expected an open session');
      const created = await state.workspace.stores.add({ name: 'Mercado' });
      server.expireAccessToken();
      server.rejectRefresh();
      await state.workspace.sync.requestSync();
      await waitForStatus(manager, 'guest');
      expect(server.records.has(created.uid)).toBe(false);

      await manager.signIn({ identifier: 'ana', password: 'secreto123' });
      const reopened = manager.getState();
      if (reopened.status !== 'ready') throw new Error('expected an open session');
      await reopened.workspace.sync.requestSync();

      expect(local.destroyed).toEqual([]);
      expect(server.records.get(created.uid)).toMatchObject({
        version: 1,
        data: { name: 'Mercado' },
      });
      expect(await reopened.workspace.store.count('outbox')).toBe(0);
    });

    it("never sends the changes kept from a revoked session under another account's session", async () => {
      const { manager, server, local, setUsers } = context;
      setUsers({ ana: ANA, beto: BETO });
      const state = manager.getState();
      if (state.status !== 'ready') throw new Error('expected an open session');
      const created = await state.workspace.stores.add({ name: 'Mercado de Ana' });
      server.expireAccessToken();
      server.rejectRefresh();
      await state.workspace.sync.requestSync();
      await waitForStatus(manager, 'guest');

      const result = await manager.signIn({ identifier: 'beto', password: 'secreto123' });
      // Held at the warning: Beto is not in, and Ana's queue is where it was.
      expect(result).toMatchObject({ kind: 'account-conflict', previousUser: ANA, pending: 1 });
      expect(manager.getState().status).toBe('guest');
      expect(await local.openStore(ANA.id).count('outbox')).toBe(1);

      await manager.confirmAccountSwitch();
      const entered = manager.getState();
      if (entered.status !== 'ready') throw new Error('expected an open session');
      await entered.workspace.sync.requestSync();

      expect(entered.workspace.user).toEqual(BETO);
      expect(local.destroyed).toEqual([ANA.id]);
      expect(await entered.workspace.store.count('outbox')).toBe(0);
      expect(await entered.workspace.stores.listByName()).toEqual([]);
      expect(server.records.has(created.uid)).toBe(false);
      expect(server.callsTo('PUT', '/stores/')).toEqual([]);
    });

    it('reports zero changes at risk after syncing what was queued', async () => {
      const { manager, server } = context;
      const state = manager.getState();
      if (state.status !== 'ready') throw new Error('expected an open session');
      const created = await state.workspace.stores.add({ name: 'Mercado' });

      expect(await manager.countChangesAtRisk()).toBe(0);
      expect(server.records.get(created.uid)?.version).toBe(1);
    });

    it('reports the exact number of unsent changes when they cannot be synced', async () => {
      const { manager, setOffline } = context;
      const state = manager.getState();
      if (state.status !== 'ready') throw new Error('expected an open session');
      setOffline(true);
      await state.workspace.stores.add({ name: 'Mercado' });
      await state.workspace.stores.add({ name: 'Aurrera' });
      await state.workspace.stores.add({ name: 'Carnicería' });

      expect(await manager.countChangesAtRisk()).toBe(3);
    });

    it('signs out: server logout, local database deleted, session cleared', async () => {
      const { manager, server, local, api, getDescriptor } = context;

      await manager.signOut();

      expect(server.callsTo('POST', '/auth/logout')).toHaveLength(1);
      expect(local.destroyed).toEqual([ANA.id]);
      expect(getDescriptor()).toBeNull();
      expect(api.hasAccessToken()).toBe(false);
      expect(manager.getState()).toEqual({ status: 'guest', notice: null, signedOut: true });
    });

    it('still cleans the device when the server cannot be reached at sign-out', async () => {
      const { manager, local, setOffline, getDescriptor } = context;
      setOffline(true);

      await manager.signOut();

      expect(local.destroyed).toEqual([ANA.id]);
      expect(getDescriptor()).toBeNull();
      expect(manager.getState()).toEqual({ status: 'guest', notice: null, signedOut: true });
    });
  });

  describe('catalog', () => {
    it('opens the account with the bundled catalog and asks the server for the current one', async () => {
      const { manager, server } = setup();
      await manager.bootstrap();

      await manager.signIn({ identifier: 'ana', password: 'secreto123' });
      await waitForStatus(manager, 'ready');

      const state = manager.getState();
      if (state.status !== 'ready') throw new Error('not ready');
      const { workspace } = state;
      expect(await workspace.store.count('ingredients')).toBe(INGREDIENT_SEED.length);
      expect((await workspace.units.findByName('tazas'))?.name).toBe('Taza');
      expect(await workspace.ingredients.search('agua')).not.toEqual([]);
      await vi.waitFor(() => expect(server.callsTo('GET', '/catalog').length).toBeGreaterThan(0));
      await vi.waitFor(async () =>
        expect(await workspace.store.get('meta', META_KEYS.catalogFetchedAt)).toBeDefined(),
      );
    });

    it('opens offline with the catalog already on the device', async () => {
      const first = setup();
      await first.manager.bootstrap();
      await first.manager.signIn({ identifier: 'ana', password: 'secreto123' });
      await waitForStatus(first.manager, 'ready');
      const calls = first.server.callsTo('GET', '/catalog').length;

      first.setOffline(true);
      const state = first.manager.getState();
      if (state.status !== 'ready') throw new Error('not ready');
      // Saving a recipe needs nothing from the network.
      const saved = await state.workspace.recipes.save({
        name: 'Agua de limón',
        visibility: 'private',
        servings: 4,
        mealTypes: ['comida'],
        durationMinutes: null,
        difficulty: null,
        cost: null,
        ingredients: [
          {
            ingredient: { name: 'limon' },
            quantity: { num: 4, den: 1, text: '4' },
            unit: { name: 'pieza' },
            store: null,
          },
        ],
        steps: [{ text: 'Exprime.' }],
      });
      expect(saved.ingredients[0]).toMatchObject({ ingredientName: 'Limón', unitName: 'Pieza' });
      expect(first.server.callsTo('GET', '/catalog').length).toBe(calls);
    });
  });
});
