// @vitest-environment node
import {
  META_KEYS,
  MemoryLocalStore,
  type ConflictRecord,
  type LocalStore,
  type MetaRow,
} from '@despensa/shared';
import type { PlanInput } from '@despensa/types';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { errorResponse } from '@/test/fake-server';
import { createTestWorkspace, draft, picture, type TestWorkspace } from '@/test/harness';
import type { LocalImageRow, LocalPlan, LocalRecipe } from '../local/records';
import type { LocalStoreRecord } from '../repositories/stores-repository';
import {
  ConflictChoiceError,
  ConflictNotFoundError,
  ConflictResolver,
  copyName,
  type SyncConflict,
} from './conflicts';

const NO_FILTERS = { durationMin: null, durationMax: null, difficulties: [], costs: [] };
const SLOT = { date: '2026-12-07', mealType: 'cena' };

function dinnerPlan(recipeUid: string | null, overrides: Partial<PlanInput> = {}): PlanInput {
  return {
    name: 'Cena del lunes',
    planType: 'day',
    startDate: '2026-12-07',
    endDate: '2026-12-07',
    mealTypes: ['cena'],
    filters: NO_FILTERS,
    meals: [{ date: '2026-12-07', mealType: 'cena', recipeUid }],
    ...overrides,
  };
}

describe('conflicts between two devices', () => {
  let ws: TestWorkspace;
  let resolver: ConflictResolver;
  let onLocalChange: ReturnType<typeof vi.fn<() => void>>;

  const open = (store?: LocalStore) => {
    ws = createTestWorkspace({ store });
    onLocalChange = vi.fn<() => void>();
    resolver = new ConflictResolver({
      store: ws.store,
      engine: ws.engine,
      recipes: ws.recipes,
      plans: ws.plans,
      shoppingLists: ws.shoppingLists,
      onLocalChange,
    });
  };

  const only = async (): Promise<SyncConflict> => {
    const conflicts = await resolver.list();
    expect(conflicts).toHaveLength(1);
    return conflicts[0] as SyncConflict;
  };
  const serverData = (uid: string) => ws.server.records.get(uid);
  const liveOnServer = (entity: string) =>
    [...ws.server.records.values()].filter(
      (record) => record.entity === entity && !record.deletedAt,
    );

  beforeEach(async () => {
    open();
    await ws.catalog.seed();
  });

  afterEach(async () => {
    await ws.store.destroy();
  });

  // ---------------------------------------------------------------------------
  // Stores
  // ---------------------------------------------------------------------------

  describe('a store', () => {
    const localStore = (uid: string) => ws.store.get<LocalStoreRecord>('stores', uid);

    /** Renamed here and on another device. */
    const editedOnBoth = async () => {
      const store = await ws.stores.add({ name: 'Mercado' });
      await ws.engine.runCycle();
      ws.server.remoteUpsert(store.uid, { name: 'Mercado del otro', description: null });
      await ws.stores.rename(store.uid, { name: 'Mercado mío' });
      const result = await ws.engine.runCycle();
      expect(result.conflicts).toBe(1);
      return store.uid;
    };

    it('edited on two devices: shows both versions and offers to keep one', async () => {
      const uid = await editedOnBoth();

      expect(await only()).toMatchObject({
        entity: 'store',
        uid,
        kind: 'both-edited',
        choices: ['keep-mine', 'keep-theirs'],
        local: { name: 'Mercado mío' },
        remote: { name: 'Mercado del otro', version: 2 },
      });
    });

    it('"Conservar la mía" sends my change on top of the version of the other device', async () => {
      const uid = await editedOnBoth();

      await resolver.resolve((await only()).opId, 'keep-mine');

      expect(onLocalChange).toHaveBeenCalledTimes(1);
      expect(await resolver.list()).toEqual([]);
      expect(await ws.outbox()).toMatchObject([
        { uid, type: 'upsert', baseVersion: 2, status: 'pending', attempts: 0 },
      ]);
      expect(await localStore(uid)).toMatchObject({ name: 'Mercado mío', syncState: 'pending' });

      const result = await ws.engine.runCycle();
      expect(result).toMatchObject({ outcome: 'completed', pushed: 1, conflicts: 0 });
      expect(serverData(uid)).toMatchObject({ version: 3, data: { name: 'Mercado mío' } });
      expect(await localStore(uid)).toMatchObject({
        name: 'Mercado mío',
        version: 3,
        syncState: 'synced',
      });
      expect(await ws.outbox()).toEqual([]);
    });

    it('"Conservar la del otro dispositivo" gives my change up without sending anything', async () => {
      const uid = await editedOnBoth();
      const sent = ws.server.callsTo('PUT', '/stores/').length;

      await resolver.resolve((await only()).opId, 'keep-theirs');

      expect(await resolver.list()).toEqual([]);
      expect(await ws.outbox()).toEqual([]);
      expect(await localStore(uid)).toMatchObject({
        name: 'Mercado del otro',
        version: 2,
        syncState: 'synced',
      });
      await ws.engine.runCycle();
      expect(ws.server.callsTo('PUT', '/stores/')).toHaveLength(sent);
      expect(serverData(uid)?.data.name).toBe('Mercado del otro');
    });

    /** Renamed here, deleted on another device. */
    const editedHereDeletedThere = async () => {
      const store = await ws.stores.add({ name: 'Mercado' });
      await ws.engine.runCycle();
      ws.server.remoteDelete(store.uid);
      await ws.stores.rename(store.uid, { name: 'Mercado mío' });
      const result = await ws.engine.runCycle();
      expect(result.conflicts).toBe(1);
      return store.uid;
    };

    it('edited here and deleted there: the deletion does not erase my change in silence', async () => {
      const uid = await editedHereDeletedThere();

      expect(await only()).toMatchObject({
        kind: 'edited-here-deleted-there',
        choices: ['keep-mine', 'keep-theirs'],
        local: { name: 'Mercado mío' },
      });
      expect(await localStore(uid)).toMatchObject({ name: 'Mercado mío', syncState: 'conflict' });
    });

    it('"Restaurar con mis cambios" creates it again with my content', async () => {
      const uid = await editedHereDeletedThere();

      await resolver.resolve((await only()).opId, 'keep-mine');

      expect(await localStore(uid)).toBeUndefined();
      const [restored] = await ws.store.query<LocalStoreRecord>('stores');
      expect(restored).toMatchObject({ name: 'Mercado mío', version: 0, syncState: 'pending' });
      expect(restored?.uid).not.toBe(uid);

      const result = await ws.engine.runCycle();
      expect(result).toMatchObject({ outcome: 'completed', pushed: 1, conflicts: 0, failed: 0 });
      expect(liveOnServer('store')).toMatchObject([
        { uid: restored?.uid, version: 1, data: { name: 'Mercado mío' } },
      ]);
      expect(await ws.store.query<LocalStoreRecord>('stores')).toMatchObject([
        { uid: restored?.uid, version: 1, syncState: 'synced' },
      ]);
    });

    it('"Aceptar la eliminación" takes it off this device', async () => {
      const uid = await editedHereDeletedThere();

      await resolver.resolve((await only()).opId, 'keep-theirs');

      expect(await localStore(uid)).toBeUndefined();
      expect(await ws.outbox()).toEqual([]);
      expect(await resolver.list()).toEqual([]);
      const result = await ws.engine.runCycle();
      expect(result).toMatchObject({ outcome: 'completed', pushed: 0, conflicts: 0 });
      expect(await ws.store.query('stores')).toEqual([]);
    });

    /** Deleted here, renamed on another device. */
    const deletedHereEditedThere = async () => {
      const store = await ws.stores.add({ name: 'Mercado' });
      await ws.engine.runCycle();
      ws.server.remoteUpsert(store.uid, { name: 'Mercado del otro', description: null });
      await ws.stores.remove(store.uid);
      const result = await ws.engine.runCycle();
      expect(result.conflicts).toBe(1);
      return store.uid;
    };

    it('deleted here and edited there: nothing is deleted until the user decides', async () => {
      const uid = await deletedHereEditedThere();

      expect(await only()).toMatchObject({
        kind: 'deleted-here-edited-there',
        choices: ['keep-mine', 'keep-theirs'],
        remote: { name: 'Mercado del otro', version: 2 },
      });
      expect(serverData(uid)?.deletedAt).toBeNull();
    });

    it('"Eliminar de todos modos" deletes the version of the other device', async () => {
      const uid = await deletedHereEditedThere();

      await resolver.resolve((await only()).opId, 'keep-mine');
      expect(await ws.outbox()).toMatchObject([{ uid, type: 'delete', baseVersion: 2 }]);

      const result = await ws.engine.runCycle();
      expect(result).toMatchObject({ outcome: 'completed', pushed: 1, conflicts: 0 });
      expect(serverData(uid)?.deletedAt).not.toBeNull();
      expect(await localStore(uid)).toBeUndefined();
    });

    it('"Conservar" brings back the version of the other device', async () => {
      const uid = await deletedHereEditedThere();

      await resolver.resolve((await only()).opId, 'keep-theirs');

      expect(await ws.outbox()).toEqual([]);
      expect(await localStore(uid)).toMatchObject({
        name: 'Mercado del otro',
        version: 2,
        deletedAt: null,
        syncState: 'synced',
      });
      expect(await ws.stores.list()).toHaveLength(1);
      await ws.engine.runCycle();
      expect(serverData(uid)?.deletedAt).toBeNull();
    });

    it('a deletion that arrives while the conflict waits turns it into "deleted there"', async () => {
      const uid = await editedOnBoth();
      ws.server.remoteDelete(uid);

      await ws.engine.runCycle();

      expect(await only()).toMatchObject({
        kind: 'edited-here-deleted-there',
        remote: { uid, version: 3, name: 'Mercado del otro' },
      });
      // Still mine on the device: a downloaded change never replaces it.
      expect(await localStore(uid)).toMatchObject({ name: 'Mercado mío', syncState: 'conflict' });
    });

    it('a newer change from the other device replaces what the conflict shows', async () => {
      const uid = await editedOnBoth();
      ws.server.remoteUpsert(uid, { name: 'Mercado del otro, otra vez', description: null });

      await ws.engine.runCycle();
      expect(await only()).toMatchObject({
        kind: 'both-edited',
        remote: { name: 'Mercado del otro, otra vez', version: 3 },
      });

      await resolver.resolve((await only()).opId, 'keep-mine');
      const result = await ws.engine.runCycle();
      expect(result).toMatchObject({ pushed: 1, conflicts: 0 });
      expect(serverData(uid)).toMatchObject({ version: 4, data: { name: 'Mercado mío' } });
    });

    it('refuses a choice that does not apply and a conflict that is gone', async () => {
      await editedOnBoth();
      const { opId } = await only();

      await expect(resolver.resolve(opId, 'keep-both')).rejects.toBeInstanceOf(ConflictChoiceError);
      expect(await resolver.list()).toHaveLength(1); // nothing was changed

      await resolver.resolve(opId, 'keep-theirs');
      await expect(resolver.resolve(opId, 'keep-theirs')).rejects.toBeInstanceOf(
        ConflictNotFoundError,
      );
    });

    it('the rest of the queue is not held back by a conflict waiting for the user', async () => {
      await editedOnBoth();
      const other = await ws.stores.add({ name: 'Carnicería' });

      const result = await ws.engine.runCycle();

      expect(result).toMatchObject({ outcome: 'completed', pushed: 1 });
      expect(await localStore(other.uid)).toMatchObject({ version: 1, syncState: 'synced' });
      expect(await resolver.list()).toHaveLength(1);
    });

    it('410 CURSOR_EXPIRED downloads everything again and keeps what is still queued', async () => {
      const uid = await editedOnBoth();
      const synced = await ws.stores.add({ name: 'Panadería' });
      await ws.engine.runCycle();
      // Gone from the server without a trace (purged): only a full download can tell.
      ws.server.records.delete(synced.uid);
      // Offline work that has not been sent when the cursor turns out to be useless.
      ws.server.intercept(() => {
        throw new TypeError('Failed to fetch');
      });
      const pending = await ws.stores.add({ name: 'Tianguis' });
      await ws.engine.runCycle();
      const cursor = (await ws.store.get<MetaRow<number>>('meta', META_KEYS.cursor))?.value;
      ws.server.intercept((call, proceed) =>
        call.path === '/sync/changes' && call.query.get('cursor') !== '0'
          ? errorResponse(410, 'CURSOR_EXPIRED', 'Descarga completa requerida.')
          : proceed(),
      );

      const result = await ws.engine.runCycle();

      expect(result).toMatchObject({ outcome: 'completed', pushed: 1 });
      expect(cursor).toBeGreaterThan(0);
      // The purged record left; the one just sent and the one in conflict stayed.
      expect(await localStore(synced.uid)).toBeUndefined();
      expect(await localStore(pending.uid)).toMatchObject({ version: 1, syncState: 'synced' });
      expect(await localStore(uid)).toMatchObject({ name: 'Mercado mío', syncState: 'conflict' });
      expect(await only()).toMatchObject({ uid, remote: { name: 'Mercado del otro' } });
      expect(await ws.store.get('meta', META_KEYS.fullResync)).toBeUndefined();
    });

    it('410 with the server unreachable for the push: nothing queued is lost', async () => {
      const first = await ws.stores.add({ name: 'Mercado' });
      await ws.engine.runCycle();
      const edited = await ws.stores.rename(first.uid, { name: 'Mercado nuevo' });
      const created = await ws.stores.add({ name: 'Tianguis' });
      // Writes fail with 503; the feed says the cursor expired.
      ws.server.intercept((call, proceed) => {
        if (call.method === 'PUT') return errorResponse(503, 'INTERNAL_ERROR', 'Sin servicio.');
        if (call.path === '/sync/changes' && call.query.get('cursor') !== '0') {
          return errorResponse(410, 'CURSOR_EXPIRED', 'Descarga completa requerida.');
        }
        return proceed();
      });
      expect((await ws.engine.runCycle()).outcome).toBe('retry');
      expect(await ws.outbox()).toHaveLength(2);

      // The writes work again; the cursor is still refused.
      ws.server.intercept((call, proceed) =>
        call.path === '/sync/changes' && call.query.get('cursor') !== '0'
          ? errorResponse(410, 'CURSOR_EXPIRED', 'Descarga completa requerida.')
          : proceed(),
      );
      const result = await ws.engine.runCycle();

      expect(result).toMatchObject({ outcome: 'completed', pushed: 2 });
      expect(await localStore(edited.uid)).toMatchObject({ name: 'Mercado nuevo', version: 2 });
      expect(await localStore(created.uid)).toMatchObject({ name: 'Tianguis', version: 1 });
      expect(await ws.outbox()).toEqual([]);
    });
  });

  // ---------------------------------------------------------------------------
  // Recipes
  // ---------------------------------------------------------------------------

  describe('a recipe', () => {
    const localRecipe = (uid: string) => ws.store.get<LocalRecipe>('recipes', uid);

    const editedOnBoth = async () => {
      const recipe = await ws.recipes.save(draft({ name: 'Guacamole' }));
      await ws.engine.runCycle();
      ws.server.remoteUpsert(
        recipe.uid,
        { ...serverData(recipe.uid)?.data, name: 'Guacamole del otro', servings: 8 },
        'recipe',
      );
      await ws.recipes.save(draft({ name: 'Guacamole mío', servings: 2 }), { uid: recipe.uid });
      const result = await ws.engine.runCycle();
      expect(result.conflicts).toBe(1);
      return recipe.uid;
    };

    it('edited on two devices: also offers to keep both', async () => {
      const uid = await editedOnBoth();

      expect(await only()).toMatchObject({
        entity: 'recipe',
        uid,
        kind: 'both-edited',
        choices: ['keep-mine', 'keep-theirs', 'keep-both'],
        local: { name: 'Guacamole mío', servings: 2 },
        remote: { name: 'Guacamole del otro', servings: 8 },
      });
    });

    it('"Conservar la mía" replaces the version of the other device', async () => {
      const uid = await editedOnBoth();

      await resolver.resolve((await only()).opId, 'keep-mine');
      const result = await ws.engine.runCycle();

      expect(result).toMatchObject({ outcome: 'completed', pushed: 1, conflicts: 0 });
      expect(serverData(uid)).toMatchObject({
        version: 3,
        data: { name: 'Guacamole mío', servings: 2 },
      });
      expect(await localRecipe(uid)).toMatchObject({ name: 'Guacamole mío', syncState: 'synced' });
    });

    it('"Conservar la del otro dispositivo" replaces mine on this device', async () => {
      const uid = await editedOnBoth();

      await resolver.resolve((await only()).opId, 'keep-theirs');

      expect(await localRecipe(uid)).toMatchObject({
        name: 'Guacamole del otro',
        servings: 8,
        version: 2,
        syncState: 'synced',
      });
      expect(await ws.outbox()).toEqual([]);
    });

    it('"Conservar ambas" keeps theirs and sends mine as a new recipe', async () => {
      const uid = await editedOnBoth();

      await resolver.resolve((await only()).opId, 'keep-both');

      expect(await resolver.list()).toEqual([]);
      const local = await ws.recipes.list({ orderBy: 'name' });
      expect(local.map((recipe) => recipe.name)).toEqual([
        'Guacamole del otro',
        'Guacamole mío (copia)',
      ]);
      const copy = local.find((recipe) => recipe.uid !== uid);
      expect(copy).toMatchObject({ servings: 2, version: 0, syncState: 'pending', image: null });

      const result = await ws.engine.runCycle();
      expect(result).toMatchObject({ outcome: 'completed', pushed: 1, conflicts: 0, failed: 0 });
      expect(serverData(uid)).toMatchObject({ version: 2, data: { name: 'Guacamole del otro' } });
      expect(serverData(copy?.uid ?? '')).toMatchObject({
        version: 1,
        data: { name: 'Guacamole mío (copia)', servings: 2 },
      });
      expect((await ws.recipes.list()).every((recipe) => recipe.syncState === 'synced')).toBe(true);
    });

    it('the copy keeps its name within the limit', () => {
      expect(copyName('Sopa')).toBe('Sopa (copia)');
      expect(copyName('x'.repeat(120))).toHaveLength(120);
      expect(copyName('x'.repeat(120)).endsWith(' (copia)')).toBe(true);
    });

    it('edited here and deleted there: restoring makes a new recipe, accepting removes it', async () => {
      const recipe = await ws.recipes.save(draft({ name: 'Guacamole' }));
      await ws.engine.runCycle();
      ws.server.remoteDelete(recipe.uid);
      await ws.recipes.save(draft({ name: 'Guacamole mío' }), { uid: recipe.uid });
      await ws.engine.runCycle();
      expect(await only()).toMatchObject({ kind: 'edited-here-deleted-there' });

      await resolver.resolve((await only()).opId, 'keep-mine');
      const result = await ws.engine.runCycle();

      expect(result).toMatchObject({ outcome: 'completed', pushed: 1, conflicts: 0, failed: 0 });
      expect(await localRecipe(recipe.uid)).toBeUndefined();
      expect(liveOnServer('recipe')).toMatchObject([{ data: { name: 'Guacamole mío' } }]);
      expect(await ws.recipes.list()).toMatchObject([
        { name: 'Guacamole mío', version: 1, syncState: 'synced' },
      ]);
    });

    it('deleted here and edited there: "Conservar" brings it back, "Eliminar de todos modos" deletes it', async () => {
      const kept = await ws.recipes.save(draft({ name: 'Sopa' }));
      const dropped = await ws.recipes.save(draft({ name: 'Arroz' }));
      await ws.engine.runCycle();
      for (const recipe of [kept, dropped]) {
        ws.server.remoteUpsert(
          recipe.uid,
          { ...serverData(recipe.uid)?.data, name: `${recipe.name} del otro` },
          'recipe',
        );
        await ws.recipes.remove(recipe.uid);
      }
      expect((await ws.engine.runCycle()).conflicts).toBe(2);
      const conflicts = await resolver.list();
      expect(conflicts.map((conflict) => conflict.kind)).toEqual([
        'deleted-here-edited-there',
        'deleted-here-edited-there',
      ]);
      // What the screen shows as "mine" is the recipe as it was before deleting it.
      expect(conflicts[0]).toMatchObject({ local: { name: 'Sopa' } });

      const opOf = (uid: string) => conflicts.find((conflict) => conflict.uid === uid)?.opId ?? '';
      await resolver.resolve(opOf(kept.uid), 'keep-theirs');
      await resolver.resolve(opOf(dropped.uid), 'keep-mine');
      const result = await ws.engine.runCycle();

      expect(result).toMatchObject({ outcome: 'completed', pushed: 1, conflicts: 0 });
      expect(await ws.recipes.list()).toMatchObject([
        { uid: kept.uid, name: 'Sopa del otro', syncState: 'synced' },
      ]);
      expect(serverData(dropped.uid)?.deletedAt).not.toBeNull();
      expect(serverData(kept.uid)?.deletedAt).toBeNull();
    });

    describe('with a picture chosen on this device', () => {
      beforeEach(async () => {
        // The in-memory adapter keeps Blobs as they are.
        await ws.store.destroy();
        open(new MemoryLocalStore());
        await ws.catalog.seed();
      });

      const images = () => ws.store.query<LocalImageRow>('images');

      it('"Conservar ambas" takes the picture not sent yet to the copy', async () => {
        const recipe = await ws.recipes.save(draft({ name: 'Guacamole' }));
        await ws.engine.runCycle();
        ws.server.remoteUpsert(
          recipe.uid,
          { ...serverData(recipe.uid)?.data, name: 'Guacamole del otro' },
          'recipe',
        );
        await ws.recipes.save(draft({ name: 'Guacamole mío' }), {
          uid: recipe.uid,
          image: { kind: 'replace', image: picture() },
        });
        await ws.engine.runCycle();
        expect(await images()).toMatchObject([{ recipeUid: recipe.uid, status: 'pending' }]);

        await resolver.resolve((await only()).opId, 'keep-both');

        const copy = (await ws.recipes.list()).find((item) => item.uid !== recipe.uid);
        expect(await images()).toMatchObject([{ recipeUid: copy?.uid, status: 'pending' }]);
        expect((await ws.outbox()).map((op) => [op.uid, op.type])).toEqual([
          [copy?.uid, 'upsert'],
          [copy?.uid, 'image'],
        ]);

        const result = await ws.engine.runCycle();
        expect(result).toMatchObject({ outcome: 'completed', pushed: 2, failed: 0 });
        expect(serverData(copy?.uid ?? '')?.image).toBeTruthy();
        expect(serverData(recipe.uid)?.image ?? null).toBeNull();
        expect(await localRecipe(copy?.uid ?? '')).toMatchObject({ syncState: 'synced' });
      });

      it('"Aceptar la eliminación" also drops the picture and its upload', async () => {
        const recipe = await ws.recipes.save(draft({ name: 'Guacamole' }));
        await ws.engine.runCycle();
        ws.server.remoteDelete(recipe.uid);
        await ws.recipes.save(draft({ name: 'Guacamole mío' }), {
          uid: recipe.uid,
          image: { kind: 'replace', image: picture() },
        });
        await ws.engine.runCycle();

        await resolver.resolve((await only()).opId, 'keep-theirs');

        expect(await images()).toEqual([]);
        expect(await ws.outbox()).toEqual([]);
        expect(await localRecipe(recipe.uid)).toBeUndefined();
      });
    });
  });

  // ---------------------------------------------------------------------------
  // Plans
  // ---------------------------------------------------------------------------

  describe('a plan', () => {
    const localPlan = (uid: string) => ws.store.get<LocalPlan>('plans', uid);

    /** Renamed on another device; a slot changed here. */
    const editedOnBoth = async () => {
      const plan = await ws.plans.accept(dinnerPlan(null));
      const sopa = await ws.recipes.save(draft({ name: 'Sopa' }));
      await ws.engine.runCycle();
      ws.server.remoteUpsert(
        plan.uid,
        { ...serverData(plan.uid)?.data, name: 'Renombrado en otro dispositivo' },
        'pantry-plan',
      );
      await ws.plans.setMeal(plan.uid, SLOT, sopa.uid);
      const result = await ws.engine.runCycle();
      expect(result.conflicts).toBe(1);
      return { uid: plan.uid, sopa };
    };

    it('edited on two devices: two choices, and its shopping list is not shown as a conflict', async () => {
      const { uid, sopa } = await editedOnBoth();

      expect(await only()).toMatchObject({
        entity: 'pantry-plan',
        uid,
        kind: 'both-edited',
        choices: ['keep-mine', 'keep-theirs'],
        local: { name: 'Cena del lunes', meals: [{ recipeUid: sopa.uid }] },
        remote: { name: 'Renombrado en otro dispositivo', meals: [{ recipeUid: null }] },
      });
      // The list waits for its plan in the queue, without a conflict of its own.
      expect((await ws.outbox()).map((op) => [op.entity, op.status])).toEqual([
        ['pantry-plan', 'conflict'],
        ['shopping-list', 'pending'],
      ]);
    });

    it('"Conservar la mía" sends my plan and then its shopping list', async () => {
      const { uid, sopa } = await editedOnBoth();

      await resolver.resolve((await only()).opId, 'keep-mine');
      const result = await ws.engine.runCycle();

      expect(result).toMatchObject({ outcome: 'completed', conflicts: 0, failed: 0 });
      expect(serverData(uid)).toMatchObject({
        version: 3,
        data: { name: 'Cena del lunes', meals: [{ recipeUid: sopa.uid }] },
      });
      expect(await localPlan(uid)).toMatchObject({ version: 3, syncState: 'synced' });
      expect(await ws.outbox()).toEqual([]);
      const list = await ws.shoppingLists.forPlan(uid);
      expect(list?.items.length).toBeGreaterThan(0);
      expect(ws.server.itemsOfList(list?.list.uid ?? '')).toHaveLength(list?.items.length ?? 0);
    });

    it('"Conservar la del otro dispositivo" takes their plan and computes the list from it', async () => {
      const { uid } = await editedOnBoth();
      expect((await ws.shoppingLists.forPlan(uid))?.items.length).toBeGreaterThan(0);

      await resolver.resolve((await only()).opId, 'keep-theirs');

      expect(await localPlan(uid)).toMatchObject({
        name: 'Renombrado en otro dispositivo',
        version: 2,
        syncState: 'synced',
        meals: [{ recipeUid: null }],
      });
      // Their plan has no recipe in that slot: nothing to buy.
      expect((await ws.shoppingLists.forPlan(uid))?.items).toEqual([]);

      const result = await ws.engine.runCycle();
      expect(result).toMatchObject({ outcome: 'completed', conflicts: 0, failed: 0 });
      expect(await ws.outbox()).toEqual([]);
      expect(serverData(uid)?.data.name).toBe('Renombrado en otro dispositivo');
    });

    it('edited here and deleted there: restoring makes a new plan with its list', async () => {
      const plan = await ws.plans.accept(dinnerPlan(null));
      const sopa = await ws.recipes.save(draft({ name: 'Sopa' }));
      await ws.engine.runCycle();
      ws.server.remoteDelete(plan.uid);
      await ws.plans.setMeal(plan.uid, SLOT, sopa.uid);
      await ws.engine.runCycle();
      expect(await only()).toMatchObject({ kind: 'edited-here-deleted-there' });

      await resolver.resolve((await only()).opId, 'keep-mine');
      const result = await ws.engine.runCycle();

      expect(result).toMatchObject({ outcome: 'completed', conflicts: 0, failed: 0 });
      expect(await localPlan(plan.uid)).toBeUndefined();
      const [restored] = await ws.plans.list();
      expect(restored).toMatchObject({
        name: 'Cena del lunes',
        version: 1,
        syncState: 'synced',
        meals: [{ recipeUid: sopa.uid }],
      });
      expect(liveOnServer('pantry-plan')).toMatchObject([{ uid: restored?.uid }]);
      expect(liveOnServer('shopping-list')).toMatchObject([{ data: { planUid: restored?.uid } }]);
      expect((await ws.shoppingLists.forPlan(restored?.uid ?? ''))?.items.length).toBeGreaterThan(
        0,
      );
      expect(await ws.outbox()).toEqual([]);
    });

    it('edited here and deleted there: accepting the deletion removes the plan and its list', async () => {
      const plan = await ws.plans.accept(dinnerPlan(null));
      const sopa = await ws.recipes.save(draft({ name: 'Sopa' }));
      await ws.engine.runCycle();
      ws.server.remoteDelete(plan.uid);
      await ws.plans.setMeal(plan.uid, SLOT, sopa.uid);
      await ws.engine.runCycle();

      await resolver.resolve((await only()).opId, 'keep-theirs');

      expect(await ws.plans.list()).toEqual([]);
      expect(await ws.shoppingLists.forPlan(plan.uid)).toBeNull();
      expect(await ws.store.query('shoppingListItems')).toEqual([]);
      expect(await ws.outbox()).toEqual([]);
      const result = await ws.engine.runCycle();
      expect(result).toMatchObject({ outcome: 'completed', pushed: 0, conflicts: 0, failed: 0 });
    });

    /** Deleted here, renamed on another device. */
    const deletedHereEditedThere = async () => {
      const sopa = await ws.recipes.save(draft({ name: 'Sopa' }));
      const plan = await ws.plans.accept(dinnerPlan(sopa.uid));
      await ws.engine.runCycle();
      ws.server.remoteUpsert(
        plan.uid,
        { ...serverData(plan.uid)?.data, name: 'Renombrado en otro dispositivo' },
        'pantry-plan',
      );
      await ws.plans.remove(plan.uid);
      expect((await ws.engine.runCycle()).conflicts).toBe(1);
      return plan.uid;
    };

    it('deleted here and edited there: "Conservar" brings the plan and its list back', async () => {
      const uid = await deletedHereEditedThere();
      expect(await only()).toMatchObject({ kind: 'deleted-here-edited-there' });
      expect(await ws.shoppingLists.forPlan(uid)).toBeNull();

      await resolver.resolve((await only()).opId, 'keep-theirs');
      expect(await localPlan(uid)).toMatchObject({
        name: 'Renombrado en otro dispositivo',
        deletedAt: null,
        syncState: 'synced',
      });
      const result = await ws.engine.runCycle();

      expect(result).toMatchObject({ outcome: 'completed', conflicts: 0, failed: 0 });
      const list = await ws.shoppingLists.forPlan(uid);
      expect(list?.items.length).toBeGreaterThan(0);
      expect(list?.list.syncState).toBe('synced');
      expect(await ws.outbox()).toEqual([]);
    });

    it('deleted here and edited there: "Eliminar de todos modos" deletes it everywhere', async () => {
      const uid = await deletedHereEditedThere();

      await resolver.resolve((await only()).opId, 'keep-mine');
      const result = await ws.engine.runCycle();

      expect(result).toMatchObject({ outcome: 'completed', pushed: 1, conflicts: 0 });
      expect(serverData(uid)?.deletedAt).not.toBeNull();
      expect(await localPlan(uid)).toBeUndefined();
      expect(liveOnServer('shopping-list')).toEqual([]);
    });
  });

  it('observes the conflicts live', async () => {
    const seen: SyncConflict[][] = [];
    const stop = resolver.observe((conflicts) => seen.push(conflicts));
    const store = await ws.stores.add({ name: 'Mercado' });
    await ws.engine.runCycle();
    ws.server.remoteUpsert(store.uid, { name: 'Otro', description: null });
    await ws.stores.rename(store.uid, { name: 'Mío' });
    await ws.engine.runCycle();
    await vi.waitFor(() => expect(seen.at(-1)).toHaveLength(1));

    await resolver.resolve((await only()).opId, 'keep-theirs');
    await vi.waitFor(() => expect(seen.at(-1)).toEqual([]));
    stop();
    expect(await ws.store.query<ConflictRecord>('conflicts')).toEqual([]);
  });
});
