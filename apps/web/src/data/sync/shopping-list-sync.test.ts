// @vitest-environment node
import { parseQuantity, type OutboxOperation, type Quantity } from '@despensa/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestWorkspace, draft, line, type TestWorkspace } from '@/test/harness';
import { addRecipeWith, itemNamed, listItems, lunchAndDinner, readItems } from '@/test/shopping';
import type { LocalShoppingItem, LocalShoppingList } from '../local/records';
import { observeSyncProblems, type SyncProblem } from './sync-problems';

const SLOT_DINNER = { date: '2026-12-07', mealType: 'cena' };

describe('shopping lists against the fake server', () => {
  let ws: TestWorkspace;

  const offline = () =>
    ws.server.intercept(() => {
      throw new TypeError('Failed to fetch');
    });
  const online = () => ws.server.intercept(null);
  const problems = () =>
    new Promise<SyncProblem[]>((resolve) => {
      const stop = observeSyncProblems(ws.store, (list) => {
        resolve(list);
        queueMicrotask(() => stop());
      });
    });
  const localList = async (planUid: string) => {
    const found = await ws.shoppingLists.forPlan(planUid);
    if (!found) throw new Error('The plan has no list on the device');
    return found;
  };
  const serverItems = (listUid: string) =>
    ws.server.itemsOfList(listUid) as unknown as LocalShoppingItem[];
  const queued = async (entity: OutboxOperation['entity']) =>
    (await ws.outbox()).filter((op) => op.entity === entity);

  /** A synced plan: soup for lunch (noodles, 2 tomatoes), tacos for dinner (1 tomato, 12 radishes). */
  const syncedPlan = async () => {
    const sopa = await addRecipeWith(ws, 'Sopa', [
      ['Fideo', '1', 'Paquete'],
      ['Jitomate', '2', 'Pieza'],
    ]);
    const tacos = await addRecipeWith(ws, 'Tacos', [
      ['Jitomate', '1', 'Pieza'],
      ['Rábano', '12', 'Pieza'],
    ]);
    const plan = await ws.plans.accept(lunchAndDinner(sopa.uid, tacos.uid));
    const result = await ws.engine.runCycle();
    expect(result).toMatchObject({ outcome: 'completed', failed: 0, conflicts: 0 });
    const { list, items } = await localList(plan.uid);
    return { sopa, tacos, plan, list, items };
  };

  beforeEach(async () => {
    ws = createTestWorkspace();
    await ws.catalog.seed();
  });

  afterEach(async () => {
    await ws.store.destroy();
  });

  describe('sending the list', () => {
    it('a plan accepted offline sends the plan and then its list with PUT /shopping-lists/:uid', async () => {
      const atole = await addRecipeWith(ws, 'Atole', [['Leche', '1', 'Taza']]);
      const licuado = await addRecipeWith(ws, 'Licuado', [['Leche', '500', 'Mililitro']]);
      await ws.engine.runCycle();

      offline();
      const plan = await ws.plans.accept(lunchAndDinner(atole.uid, licuado.uid));
      expect((await ws.engine.runCycle()).outcome).toBe('retry');
      expect(readItems(await listItems(ws, plan.uid))).toEqual(['740 ml de leche']);
      ws.server.calls.length = 0;

      online();
      const result = await ws.engine.runCycle();

      expect(result).toMatchObject({ outcome: 'completed', pushed: 2, failed: 0, conflicts: 0 });
      const writes = ws.server.calls.filter((call) => call.method === 'PUT');
      expect(writes.map((call) => call.path.split('/')[1])).toEqual([
        'pantry-plans',
        'shopping-lists',
      ]);
      const { list, items } = await localList(plan.uid);
      const put = writes[1];
      expect(put?.path).toBe(`/shopping-lists/${list.uid}`);
      expect(put?.headers.get('Idempotency-Key')).toBeTruthy();
      expect(put?.body).toEqual({
        baseVersion: 0,
        data: {
          planUid: plan.uid,
          generatedAt: list.generatedAt,
          items: [
            {
              uid: items[0]?.uid,
              ingredientUid: items[0]?.ingredientUid,
              ingredientName: 'Leche',
              quantity: { num: 740, den: 1 },
              unitUid: items[0]?.unitUid,
              unitName: 'ml',
              storeUid: null,
              storeName: null,
              origin: 'recipes',
              excluded: false,
              sources: [
                {
                  recipeUid: atole.uid,
                  recipeName: 'Atole',
                  date: '2026-12-07',
                  mealType: 'comida',
                  quantityText: '1',
                  unitName: 'taza',
                },
                {
                  recipeUid: licuado.uid,
                  recipeName: 'Licuado',
                  date: '2026-12-07',
                  mealType: 'cena',
                  quantityText: '500',
                  unitName: 'ml',
                },
              ],
              checked: false,
              checkedAt: null,
              sortOrder: 0,
            },
          ],
        },
      });
      // What the server answered is what stays: header and products, each in its table.
      expect(list).toMatchObject({ version: 1, syncState: 'synced', planUid: plan.uid });
      expect(list).not.toHaveProperty('items');
      expect(items).toMatchObject([{ version: 1, syncState: 'synced', listUid: list.uid }]);
      expect(await ws.outbox()).toEqual([]);
    });

    it('changing a slot sends the new list on top of the one the server has', async () => {
      const { plan, list, items } = await syncedPlan();
      expect(readItems(items)).toEqual([
        '1 paquete de fideo',
        '3 piezas de jitomate',
        '12 piezas de rábano',
      ]);
      const radishes = itemNamed(items, '12 piezas de rábano');
      await ws.shoppingLists.setChecked(radishes.uid, true);
      await ws.engine.runCycle();

      // Nothing for dinner: radishes go away, tomatoes change, noodles stay as they were.
      await ws.plans.setMeal(plan.uid, SLOT_DINNER, null);
      const result = await ws.engine.runCycle();

      expect(result).toMatchObject({ outcome: 'completed', failed: 0, conflicts: 0 });
      const puts = ws.server.callsTo('PUT', '/shopping-lists/');
      expect(puts).toHaveLength(2);
      expect(puts.at(-1)?.body).toMatchObject({ baseVersion: 1 });
      const after = await localList(plan.uid);
      expect(after.list).toMatchObject({ uid: list.uid, version: 2, syncState: 'synced' });
      expect(readItems(after.items)).toEqual(['1 paquete de fideo', '2 piezas de jitomate']);
      // The server has exactly the same products; the ones that went away are deleted there.
      expect(readItems(serverItems(list.uid))).toEqual(readItems(after.items));
      expect(ws.server.records.get(radishes.uid)?.deletedAt).not.toBeNull();
      // Same noodles as before: same product on both sides.
      expect(itemNamed(after.items, '1 paquete de fideo').uid).toBe(
        itemNamed(items, '1 paquete de fideo').uid,
      );
    });

    it('the list waits for its plan: while the plan is refused, the list is not sent', async () => {
      const mole = ws.server.publishForeign({ name: 'Mole de olla', mealTypes: ['cena'] });
      await ws.savedRecipes.save(mole);
      await ws.engine.runCycle();
      const plan = await ws.plans.accept(lunchAndDinner(null, mole.uid));
      const [item] = await listItems(ws, plan.uid);
      await ws.shoppingLists.setChecked(item?.uid ?? '', true);
      // Its author makes it private before this device sends the plan.
      ws.server.hideForeign(mole.uid);

      const refused = await ws.engine.runCycle();

      expect(refused).toMatchObject({ outcome: 'completed', failed: 1 });
      expect(ws.server.callsTo('PUT', '/shopping-lists/')).toEqual([]);
      expect(ws.server.callsTo('PATCH', '/shopping-list-items/')).toEqual([]);
      // Only the plan is a problem the user has to look at.
      expect((await problems()).map((problem) => problem.entity)).toEqual(['pantry-plan']);

      // Fixing the plan lets everything through, in order.
      await ws.plans.setMeal(plan.uid, SLOT_DINNER, null);
      const fixed = await ws.engine.runCycle();

      expect(fixed).toMatchObject({ outcome: 'completed', failed: 0 });
      expect(await ws.outbox()).toEqual([]);
      expect(await problems()).toEqual([]);
      expect(await localList(plan.uid)).toMatchObject({
        list: { version: 1, syncState: 'synced' },
        items: [],
      });
    });
  });

  describe('marking products', () => {
    it('a mark made offline is sent with PATCH, without baseVersion and with an Idempotency-Key', async () => {
      const { plan, items } = await syncedPlan();
      const noodles = itemNamed(items, '1 paquete de fideo');

      offline();
      await ws.shoppingLists.setChecked(noodles.uid, true);
      expect((await ws.engine.runCycle()).outcome).toBe('retry');
      expect(itemNamed(await listItems(ws, plan.uid), '1 paquete de fideo')).toMatchObject({
        checked: true,
        syncState: 'pending',
      });

      online();
      const result = await ws.engine.runCycle();

      expect(result).toMatchObject({ outcome: 'completed', pushed: 1, failed: 0 });
      const [patch] = ws.server.callsTo('PATCH', '/shopping-list-items/');
      const local = itemNamed(await listItems(ws, plan.uid), '1 paquete de fideo');
      expect(patch?.path).toBe(`/shopping-list-items/${noodles.uid}`);
      expect(patch?.headers.get('Idempotency-Key')).toBeTruthy();
      expect(patch?.body).toEqual({ data: { checked: true, checkedAt: local.checkedAt } });
      expect(local).toMatchObject({ checked: true, version: 2, syncState: 'synced' });
      expect(ws.server.records.get(noodles.uid)?.data).toMatchObject({ checked: true });
      expect(await ws.outbox()).toEqual([]);
    });

    it('several marks of one product made offline travel as one PATCH with the last state', async () => {
      const { items } = await syncedPlan();
      const noodles = itemNamed(items, '1 paquete de fideo');
      const radishes = itemNamed(items, '12 piezas de rábano');

      offline();
      await ws.shoppingLists.setChecked(noodles.uid, true);
      await ws.shoppingLists.setChecked(noodles.uid, false);
      await ws.shoppingLists.setChecked(noodles.uid, true);
      await ws.shoppingLists.setChecked(noodles.uid, false);
      await ws.shoppingLists.setChecked(radishes.uid, true);
      expect(await queued('shopping-list-item')).toHaveLength(2);
      online();
      await ws.engine.runCycle();

      const patches = ws.server.callsTo('PATCH', '/shopping-list-items/');
      expect(
        patches.map((call) => [
          call.path.split('/').at(-1),
          (call.body as { data: { checked: boolean } }).data.checked,
        ]),
      ).toEqual([
        [noodles.uid, false],
        [radishes.uid, true],
      ]);
      expect(ws.server.records.get(noodles.uid)?.data).toMatchObject({ checked: false });
      expect(ws.server.records.get(radishes.uid)?.data).toMatchObject({ checked: true });
    });

    it('a mark repeated after a lost answer is not applied twice', async () => {
      const { items } = await syncedPlan();
      const noodles = itemNamed(items, '1 paquete de fideo');
      await ws.shoppingLists.setChecked(noodles.uid, true);
      // The server applies it, the answer never arrives.
      ws.server.intercept((call, proceed) => {
        if (call.method !== 'PATCH') return proceed();
        proceed();
        throw new TypeError('Failed to fetch');
      });
      expect((await ws.engine.runCycle()).outcome).toBe('retry');

      online();
      await ws.engine.runCycle();

      const patches = ws.server.callsTo('PATCH', '/shopping-list-items/');
      expect(patches).toHaveLength(2);
      expect(patches[0]?.headers.get('Idempotency-Key')).toBe(
        patches[1]?.headers.get('Idempotency-Key'),
      );
      expect(ws.server.records.get(noodles.uid)?.version).toBe(2);
      expect(await ws.outbox()).toEqual([]);
    });

    it('404: a mark for a product that no longer exists is dropped without telling the user', async () => {
      const { plan, list, items } = await syncedPlan();
      const noodles = itemNamed(items, '1 paquete de fideo');
      // Another device generated the list again and the noodles came out with a new identity.
      ws.server.remoteRegenerate(list.uid, (current) =>
        current.map((item) =>
          item.uid === noodles.uid
            ? { ...item, uid: '99999999-9999-4999-8999-999999999999' }
            : item,
        ),
      );
      await ws.shoppingLists.setChecked(noodles.uid, true);

      const result = await ws.engine.runCycle();

      expect(ws.server.callsTo('PATCH', '/shopping-list-items/')).toHaveLength(1);
      expect(result).toMatchObject({ outcome: 'completed', failed: 0, conflicts: 0 });
      expect(await ws.outbox()).toEqual([]);
      expect(await problems()).toEqual([]);
      // The feed of the same cycle brought the list of the other device.
      const after = await listItems(ws, plan.uid);
      expect(after.map((item) => item.uid)).not.toContain(noodles.uid);
      expect(itemNamed(after, '1 paquete de fideo')).toMatchObject({
        uid: '99999999-9999-4999-8999-999999999999',
        checked: false,
        syncState: 'synced',
      });
    });

    it('any other refusal of a mark is kept as a problem (only 404 is silent)', async () => {
      const { items } = await syncedPlan();
      const noodles = itemNamed(items, '1 paquete de fideo');
      await ws.shoppingLists.setChecked(noodles.uid, true);
      ws.server.intercept((call, proceed) =>
        call.method === 'PATCH'
          ? new Response(
              JSON.stringify({
                error: { status: 422, code: 'VALIDATION_ERROR', message: 'Revisa la marca.' },
              }),
              { status: 422, headers: { 'Content-Type': 'application/json' } },
            )
          : proceed(),
      );

      const result = await ws.engine.runCycle();

      expect(result).toMatchObject({ failed: 1 });
      expect(await queued('shopping-list-item')).toMatchObject([{ status: 'failed' }]);
    });

    it('a mark made right after accepting, all offline, goes after the list that creates the product', async () => {
      const sopa = await addRecipeWith(ws, 'Sopa', [['Fideo', '1', 'Paquete']]);
      await ws.engine.runCycle();
      offline();
      const plan = await ws.plans.accept(lunchAndDinner(sopa.uid, null));
      const [noodles] = await listItems(ws, plan.uid);
      await ws.shoppingLists.setChecked(noodles?.uid ?? '', true);
      await ws.engine.runCycle();
      ws.server.calls.length = 0;

      online();
      const result = await ws.engine.runCycle();

      expect(result).toMatchObject({ outcome: 'completed', pushed: 3, failed: 0 });
      expect(
        ws.server.calls
          .filter((call) => call.method !== 'GET')
          .map((call) => `${call.method} /${call.path.split('/')[1]}`),
      ).toEqual(['PUT /pantry-plans', 'PUT /shopping-lists', 'PATCH /shopping-list-items']);
      expect(ws.server.records.get(noodles?.uid ?? '')?.data).toMatchObject({ checked: true });
      expect((await listItems(ws, plan.uid))[0]).toMatchObject({
        checked: true,
        syncState: 'synced',
      });
    });

    it('a product marked on another device arrives through the feed', async () => {
      const { plan, items } = await syncedPlan();
      const noodles = itemNamed(items, '1 paquete de fideo');
      ws.server.remoteCheck(noodles.uid, true, '2026-12-08T09:00:00.000Z');

      await ws.engine.runCycle();

      expect(itemNamed(await listItems(ws, plan.uid), '1 paquete de fideo')).toMatchObject({
        checked: true,
        checkedAt: '2026-12-08T09:00:00.000Z',
        syncState: 'synced',
      });
    });

    it('marked on two devices: the latest mark wins and nothing is shown', async () => {
      const { plan, items } = await syncedPlan();
      const noodles = itemNamed(items, '1 paquete de fideo');
      const radishes = itemNamed(items, '12 piezas de rábano');
      // There: noodles unmarked long ago, radishes marked in the far future.
      ws.server.remoteCheck(noodles.uid, false, '2020-01-01T00:00:00.000Z');
      ws.server.remoteCheck(radishes.uid, true, '2999-01-01T00:00:00.000Z');
      // Here, now: the opposite.
      await ws.shoppingLists.setChecked(noodles.uid, true);
      await ws.shoppingLists.setChecked(radishes.uid, true);
      await ws.shoppingLists.setChecked(radishes.uid, false);

      const result = await ws.engine.runCycle();

      expect(result).toMatchObject({ outcome: 'completed', failed: 0, conflicts: 0 });
      expect(await problems()).toEqual([]);
      const after = await listItems(ws, plan.uid);
      // The local mark is newer for the noodles, the remote one for the radishes.
      expect(itemNamed(after, '1 paquete de fideo')).toMatchObject({ checked: true });
      expect(itemNamed(after, '12 piezas de rábano')).toMatchObject({
        checked: true,
        checkedAt: '2999-01-01T00:00:00.000Z',
        syncState: 'synced',
      });
    });
  });

  describe('the list from other devices', () => {
    it('a list generated on another device arrives through the feed, header and products', async () => {
      const { plan, list, items } = await syncedPlan();
      const second = createTestWorkspace({ server: ws.server });
      await second.catalog.seed();
      try {
        await second.engine.runCycle();

        const there = await second.shoppingLists.forPlan(plan.uid);
        expect(there?.list).toMatchObject({ uid: list.uid, version: 1, syncState: 'synced' });
        expect(there?.list).not.toHaveProperty('items');
        expect(readItems(there?.items ?? [])).toEqual(readItems(items));
        expect(there?.items.map((item) => item.uid)).toEqual(items.map((item) => item.uid));
      } finally {
        await second.store.destroy();
      }
    });

    it('generated again there while it was generated again here: no conflict is shown, marks survive', async () => {
      const { plan, list, items } = await syncedPlan();
      const noodles = itemNamed(items, '1 paquete de fideo');
      // The other device marked the noodles and generated the list again (same products).
      ws.server.remoteCheck(noodles.uid, true, '2999-01-01T00:00:00.000Z');
      ws.server.remoteRegenerate(list.uid);
      // This one, without knowing, emptied dinner (tomatoes change, radishes go)
      // and then bought the tomatoes.
      await ws.plans.setMeal(plan.uid, SLOT_DINNER, null);
      const tomatoes = itemNamed(await listItems(ws, plan.uid), '2 piezas de jitomate');
      await ws.shoppingLists.setChecked(tomatoes.uid, true);

      const result = await ws.engine.runCycle();

      expect(result).toMatchObject({ outcome: 'completed', failed: 0, conflicts: 0 });
      expect(await problems()).toEqual([]);
      expect(await ws.store.query('conflicts')).toEqual([]);
      expect(await ws.outbox()).toEqual([]);
      // Refused once (409, which only describes the header), computed again on
      // the server's version and accepted; the mark went after the list.
      const writes = ws.server.calls
        .filter((call) => /^\/shopping-list/.test(call.path))
        .slice(-3)
        .map((call) => [call.method, (call.body as { baseVersion?: number }).baseVersion]);
      expect(writes).toEqual([
        ['PUT', 1],
        ['PUT', 2],
        ['PATCH', undefined],
      ]);
      const after = await localList(plan.uid);
      expect(after.list).toMatchObject({ version: 3, syncState: 'synced' });
      expect(readItems(after.items)).toEqual(['1 paquete de fideo', '2 piezas de jitomate']);
      // The noodles kept their uid, so the server kept the mark of the other
      // device even though this one sent them unmarked.
      expect(itemNamed(after.items, '1 paquete de fideo')).toMatchObject({
        uid: noodles.uid,
        checked: true,
        checkedAt: '2999-01-01T00:00:00.000Z',
        syncState: 'synced',
      });
      expect(itemNamed(after.items, '2 piezas de jitomate')).toMatchObject({
        checked: true,
        syncState: 'synced',
      });
      expect(readItems(serverItems(list.uid))).toEqual(readItems(after.items));
      expect(serverItems(list.uid).map((item) => item.checked)).toEqual([true, true]);
    });

    it('the plan already had a list on the server: it is adopted and nothing is written when both agree', async () => {
      const { plan, list, items } = await syncedPlan();
      ws.server.remoteCheck(items[0]?.uid ?? '', true, '2026-12-08T09:00:00.000Z');
      // A second device has the plan but not its list yet, and generates one.
      const second = createTestWorkspace({ server: ws.server });
      await second.catalog.seed();
      try {
        await second.engine.runCycle();
        await second.store.transaction(second.shoppingLists.tables, (tx) =>
          second.shoppingLists.removeForPlanWithin(tx, plan.uid),
        );
        await second.shoppingLists.regenerate(plan.uid);
        const mine = await second.shoppingLists.forPlan(plan.uid);
        expect(mine?.list.uid).not.toBe(list.uid);

        const result = await second.engine.runCycle();

        expect(result).toMatchObject({ outcome: 'completed', failed: 0, conflicts: 0 });
        expect(ws.server.callsTo('PUT', '/shopping-lists/')).toHaveLength(2);
        expect(await second.outbox()).toEqual([]);
        const adopted = await second.shoppingLists.forPlan(plan.uid);
        expect(adopted?.list).toMatchObject({ uid: list.uid, version: 1, syncState: 'synced' });
        expect(adopted?.items.map((item) => [item.uid, item.checked, item.syncState])).toEqual(
          items.map((item, index) => [item.uid, index === 0, 'synced']),
        );
        // Only one list and its three products are left on the device.
        expect(await second.store.query('shoppingLists', { includeDeleted: true })).toHaveLength(1);
        expect(
          await second.store.query('shoppingListItems', { includeDeleted: true }),
        ).toHaveLength(3);
      } finally {
        await second.store.destroy();
      }
    });

    it('adopted list that says something else: this device sends its generation as a new version of it', async () => {
      const { plan, list, items, sopa } = await syncedPlan();
      const second = createTestWorkspace({ server: ws.server });
      await second.catalog.seed();
      try {
        await second.engine.runCycle();
        await second.store.transaction(second.shoppingLists.tables, (tx) =>
          second.shoppingLists.removeForPlanWithin(tx, plan.uid),
        );
        // Dinner changes here; the list it generates is new and has other amounts.
        await second.plans.setMeal(plan.uid, SLOT_DINNER, sopa.uid);
        const mine = itemNamed(await listItems(second, plan.uid), '2 paquetes de fideo');
        await second.shoppingLists.setChecked(mine.uid, true);

        const result = await second.engine.runCycle();

        expect(result).toMatchObject({ outcome: 'completed', failed: 0, conflicts: 0 });
        expect(await second.outbox()).toEqual([]);
        const after = await second.shoppingLists.forPlan(plan.uid);
        expect(after?.list).toMatchObject({ uid: list.uid, version: 2, syncState: 'synced' });
        expect(readItems(after?.items ?? [])).toEqual([
          '2 paquetes de fideo',
          '4 piezas de jitomate',
        ]);
        // The mark made on the list that was never sent travelled with the new version.
        expect(after?.items[0]).toMatchObject({ checked: true, syncState: 'synced' });
        expect(readItems(serverItems(list.uid))).toEqual(readItems(after?.items ?? []));
        expect(serverItems(list.uid)[0]).toMatchObject({ checked: true });
        expect(ws.server.records.get(items[2]?.uid ?? '')?.deletedAt).not.toBeNull();
      } finally {
        await second.store.destroy();
      }
    });

    it('the feed does not come in order of dependency: products before their list, the list before its plan', async () => {
      const { plan, list, items } = await syncedPlan();
      // Rewritten "there" in the opposite order: products, then the list, then the plan.
      ws.server.remoteRegenerate(list.uid);
      ws.server.remoteUpsert(
        list.uid,
        { ...ws.server.records.get(list.uid)?.data },
        'shopping-list',
      );
      ws.server.remoteUpsert(plan.uid, { ...ws.server.records.get(plan.uid)?.data }, 'pantry-plan');
      const second = createTestWorkspace({ server: ws.server });
      await second.catalog.seed();
      const feed: string[] = [];
      second.server.intercept(async (call, proceed) => {
        const response = proceed();
        if (call.path === '/sync/changes') {
          const body = (await response.clone().json()) as {
            data: { changes: Array<{ entity: string }> };
          };
          feed.push(...body.data.changes.map((change) => change.entity));
        }
        return response;
      });
      try {
        const result = await second.engine.runCycle();

        expect(result).toMatchObject({ outcome: 'completed', failed: 0 });
        const interesting = feed.filter((entity) => /plan|shopping/.test(entity));
        expect(interesting).toEqual([
          'shopping-list-item',
          'shopping-list-item',
          'shopping-list-item',
          'shopping-list',
          'pantry-plan',
        ]);
        const there = await second.shoppingLists.forPlan(plan.uid);
        expect(there?.list.uid).toBe(list.uid);
        expect(readItems(there?.items ?? [])).toEqual(readItems(items));
      } finally {
        second.server.intercept(null);
        await second.store.destroy();
      }
    });

    it('a conflict the server does not describe is dropped in silence and the feed brings its list', async () => {
      const { plan, list, sopa } = await syncedPlan();
      ws.server.remoteRegenerate(list.uid);
      await ws.plans.setMeal(plan.uid, SLOT_DINNER, sopa.uid);
      ws.server.intercept((call, proceed) =>
        call.method === 'PUT' && call.path.startsWith('/shopping-lists/')
          ? new Response(
              JSON.stringify({
                error: { status: 409, code: 'VERSION_CONFLICT', message: 'Cambió.' },
              }),
              { status: 409, headers: { 'Content-Type': 'application/json' } },
            )
          : proceed(),
      );

      const result = await ws.engine.runCycle();

      expect(result).toMatchObject({ outcome: 'completed', conflicts: 0, failed: 0 });
      expect(await problems()).toEqual([]);
      expect(await queued('shopping-list')).toEqual([]);
      expect((await localList(plan.uid)).list).toMatchObject({ version: 2, syncState: 'synced' });
      // The server's list is not what the plan needs now: the screen offers "Actualizar lista".
      expect(await ws.shoppingLists.isOutdated(plan.uid)).toBe(true);
    });
  });

  describe('pantry review and slots', () => {
    const amount = (text: string): Quantity => {
      const parsed = parseQuantity(text);
      if (!parsed.ok) throw new Error(text);
      return parsed.value;
    };

    it('offline: "No lo necesito" and a product added by hand travel in the list and stay', async () => {
      const { plan, list, items } = await syncedPlan();
      const radishes = itemNamed(items, '12 piezas de rábano');
      offline();
      await ws.shoppingLists.setExcluded(plan.uid, radishes.uid, true);
      const added = await ws.shoppingLists.addManual(plan.uid, {
        ingredient: { name: 'Chile piquín molido extra' },
        quantity: amount('50'),
        unit: { name: 'Gramo' },
        store: null,
      });
      expect((await ws.engine.runCycle()).outcome).toBe('retry');
      ws.server.calls.length = 0;

      online();
      const result = await ws.engine.runCycle();

      expect(result).toMatchObject({ outcome: 'completed', failed: 0, conflicts: 0 });
      // One PUT with the whole list (both changes compacted) and the new
      // ingredient, in any order: the server does not check catalog uids of a list.
      expect(
        ws.server.calls
          .filter((call) => call.method === 'PUT')
          .map((call) => call.path.split('/')[1])
          .sort(),
      ).toEqual(['ingredients', 'shopping-lists']);
      const remote = serverItems(list.uid);
      expect(remote.find((item) => item.uid === radishes.uid)).toMatchObject({
        excluded: true,
        origin: 'recipes',
      });
      expect(remote.find((item) => item.uid === added)).toMatchObject({
        origin: 'manual',
        excluded: false,
        sources: [],
        ingredientName: 'Chile piquín molido extra',
      });
      const after = await localList(plan.uid);
      expect(after.list).toMatchObject({ version: 2, syncState: 'synced' });
      expect(after.items.find((item) => item.uid === added)).toMatchObject({
        origin: 'manual',
        syncState: 'synced',
      });
      expect(after.items.find((item) => item.uid === radishes.uid)?.excluded).toBe(true);
    });

    it('removing and adding slots sends the plan with its meal types and the list after it', async () => {
      const { plan, list, sopa } = await syncedPlan();
      ws.server.calls.length = 0;

      await ws.plans.removeMeal(plan.uid, SLOT_DINNER);
      await ws.plans.addMeal(plan.uid, { date: '2026-12-07', mealType: 'postre' }, null);
      const result = await ws.engine.runCycle();

      expect(result).toMatchObject({ outcome: 'completed', failed: 0, conflicts: 0 });
      const [planPut, listPut] = ws.server.calls.filter((call) => call.method === 'PUT');
      expect(planPut?.path).toBe(`/pantry-plans/${plan.uid}`);
      expect((planPut?.body as { data: { mealTypes: string[] } }).data).toMatchObject({
        mealTypes: ['comida', 'postre'],
        meals: [
          { date: '2026-12-07', mealType: 'comida', recipeUid: sopa.uid },
          { date: '2026-12-07', mealType: 'postre', recipeUid: null },
        ],
      });
      expect(listPut?.path).toBe(`/shopping-lists/${list.uid}`);
      expect(readItems(serverItems(list.uid))).toEqual([
        '1 paquete de fideo',
        '2 piezas de jitomate',
      ]);
    });

    it('generated again there while the pantry was reviewed here: the review is kept, nothing is shown', async () => {
      const { plan, list, items } = await syncedPlan();
      // The other device generated the list again and bought the noodles.
      const noodles = itemNamed(items, '1 paquete de fideo');
      ws.server.remoteCheck(noodles.uid, true, '2999-01-01T00:00:00.000Z');
      ws.server.remoteRegenerate(list.uid);
      // Here, without knowing: radishes are at home and pepper is added.
      await ws.shoppingLists.setExcluded(
        plan.uid,
        itemNamed(items, '12 piezas de rábano').uid,
        true,
      );
      const added = await ws.shoppingLists.addManual(plan.uid, {
        ingredient: { name: 'Pimienta' },
        quantity: amount('50'),
        unit: { name: 'Gramo' },
        store: null,
      });

      const result = await ws.engine.runCycle();

      expect(result).toMatchObject({ outcome: 'completed', failed: 0, conflicts: 0 });
      expect(await problems()).toEqual([]);
      expect(await ws.outbox()).toEqual([]);
      const after = await localList(plan.uid);
      expect(itemNamed(after.items, '12 piezas de rábano').excluded).toBe(true);
      expect(itemNamed(after.items, '50 g de pimienta negra')).toMatchObject({
        uid: added,
        origin: 'manual',
      });
      expect(itemNamed(after.items, '1 paquete de fideo').checked).toBe(true);
      expect(readItems(serverItems(list.uid))).toEqual(readItems(after.items));
      expect(serverItems(list.uid).find((item) => item.uid === added)?.origin).toBe('manual');
    });
  });

  describe('deleting the plan', () => {
    it('sends only DELETE /pantry-plans/:uid; the server removes the list and its products', async () => {
      const { plan, list, items } = await syncedPlan();
      await ws.shoppingLists.setChecked(items[0]?.uid ?? '', true);

      await ws.plans.remove(plan.uid);
      ws.server.calls.length = 0;
      const result = await ws.engine.runCycle();

      expect(result).toMatchObject({ outcome: 'completed', failed: 0 });
      expect(
        ws.server.calls
          .filter((call) => call.method !== 'GET')
          .map((call) => `${call.method} ${call.path}`),
      ).toEqual([`DELETE /pantry-plans/${plan.uid}`]);
      expect(ws.server.records.get(list.uid)?.deletedAt).not.toBeNull();
      expect(ws.server.itemsOfList(list.uid)).toEqual([]);
      expect(await ws.store.query<LocalShoppingList>('shoppingLists')).toEqual([]);
      expect(await ws.store.query<LocalShoppingItem>('shoppingListItems')).toEqual([]);
      expect(await ws.outbox()).toEqual([]);
    });

    it('a plan deleted on another device takes its list off this one through the feed', async () => {
      const { plan, items } = await syncedPlan();
      // A mark that will find nothing: the product is gone with the plan.
      await ws.shoppingLists.setChecked(items[0]?.uid ?? '', true);
      ws.server.remoteDelete(plan.uid);

      const result = await ws.engine.runCycle();

      expect(result).toMatchObject({ outcome: 'completed', failed: 0, conflicts: 0 });
      expect(await ws.plans.list()).toEqual([]);
      expect(await ws.store.query('shoppingLists', { includeDeleted: true })).toEqual([]);
      expect(await ws.store.query('shoppingListItems', { includeDeleted: true })).toEqual([]);
      expect(await ws.outbox()).toEqual([]);
      expect(await problems()).toEqual([]);
    });
  });

  it('a recipe edited after the plan does not send anything about the list until it is updated', async () => {
    const { plan, list, sopa } = await syncedPlan();
    await ws.recipes.save(
      draft({
        name: 'Sopa',
        mealTypes: ['comida', 'cena'],
        ingredients: [line('Fideo', '2', 'Paquete'), line('Jitomate', '2', 'Pieza')],
      }),
      { uid: sopa.uid },
    );
    await ws.engine.runCycle();
    expect(ws.server.callsTo('PUT', '/shopping-lists/')).toHaveLength(1);

    await ws.shoppingLists.regenerate(plan.uid);
    await ws.engine.runCycle();

    expect(ws.server.callsTo('PUT', '/shopping-lists/')).toHaveLength(2);
    expect(readItems(serverItems(list.uid))).toEqual([
      '2 paquetes de fideo',
      '3 piezas de jitomate',
      '12 piezas de rábano',
    ]);
  });
});
