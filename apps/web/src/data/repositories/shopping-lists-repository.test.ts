// @vitest-environment node
import { parseQuantity, type OutboxOperation, type Quantity } from '@despensa/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestWorkspace, draft, line, type TestWorkspace } from '@/test/harness';
import { addRecipeWith, itemNamed, listItems, lunchAndDinner, readItems } from '@/test/shopping';
import type { LocalShoppingItem, LocalShoppingList, PlanShoppingList } from '../local/records';
import { PlanRecipesUnavailableError } from './plans-repository';
import { ShoppingListNotFoundError } from './shopping-lists-repository';

const SLOT_LUNCH = { date: '2026-12-07', mealType: 'comida' };
const SLOT_DINNER = { date: '2026-12-07', mealType: 'cena' };

describe('ShoppingListsRepository', () => {
  let ws: TestWorkspace;

  const lists = () => ws.store.query<LocalShoppingList>('shoppingLists', { includeDeleted: true });
  const allItems = () =>
    ws.store.query<LocalShoppingItem>('shoppingListItems', { includeDeleted: true });
  const queued = async (entity: OutboxOperation['entity']) =>
    (await ws.outbox()).filter((op) => op.entity === entity);

  beforeEach(async () => {
    ws = createTestWorkspace();
    await ws.catalog.seed();
  });

  afterEach(async () => {
    await ws.store.destroy();
  });

  describe('generating', () => {
    it('accepting a plan generates its list in the same step and queues it after the plan', async () => {
      const atole = await addRecipeWith(ws, 'Atole', [
        ['Leche', '1', 'Taza'],
        ['Canela', '1', 'Rama', 'Mercado'],
      ]);
      const licuado = await addRecipeWith(ws, 'Licuado', [['Leche', '500', 'Mililitro']]);
      await ws.engine.runCycle();
      ws.server.calls.length = 0;

      const plan = await ws.plans.accept(lunchAndDinner(atole.uid, licuado.uid));

      const list = await ws.shoppingLists.forPlan(plan.uid);
      expect(list?.list).toMatchObject({ planUid: plan.uid, version: 0, syncState: 'pending' });
      expect(readItems(list?.items ?? [])).toEqual(['1 rama de canela', '740 ml de leche']);
      expect(list?.items).toMatchObject([
        { storeName: 'Mercado', checked: false, checkedAt: null, sortOrder: 0 },
        {
          storeUid: null,
          storeName: null,
          sortOrder: 1,
          sources: [
            { recipeUid: atole.uid, recipeName: 'Atole', mealType: 'comida', quantityText: '1' },
            { recipeUid: licuado.uid, recipeName: 'Licuado', mealType: 'cena' },
          ],
        },
      ]);

      const queue = await ws.outbox();
      expect(queue.map((op) => [op.entity, op.type, op.baseVersion])).toEqual([
        ['pantry-plan', 'upsert', 0],
        ['shopping-list', 'upsert', 0],
      ]);
      expect(queue[1]?.uid).toBe(list?.list.uid);
      expect(queue[1]?.payload).toMatchObject({
        planUid: plan.uid,
        items: [{ ingredientName: 'Canela' }, { ingredientName: 'Leche', unitName: 'ml' }],
      });
      // Nothing went to the network: the sync engine does that.
      expect(ws.server.calls).toEqual([]);
    });

    it('a plan without recipes gets an empty list', async () => {
      const plan = await ws.plans.accept(lunchAndDinner(null, null));

      expect(await ws.shoppingLists.forPlan(plan.uid)).toMatchObject({ items: [] });
      expect(await queued('shopping-list')).toHaveLength(1);
    });

    it('a plan that cannot be accepted leaves no list behind', async () => {
      await expect(
        ws.plans.accept(lunchAndDinner('00000000-0000-4000-8000-000000000001', null)),
      ).rejects.toBeInstanceOf(PlanRecipesUnavailableError);

      expect(await lists()).toEqual([]);
      expect(await allItems()).toEqual([]);
      expect(await ws.outbox()).toEqual([]);
    });
  });

  describe('generating again', () => {
    it('changing a slot keeps what was bought when product and amount did not change', async () => {
      const sopa = await addRecipeWith(ws, 'Sopa', [
        ['Jitomate', '2', 'Pieza'],
        ['Fideo', '1', 'Paquete'],
      ]);
      const tacos = await addRecipeWith(ws, 'Tacos', [
        ['Jitomate', '1', 'Pieza'],
        ['Rábano', '12', 'Pieza'],
      ]);
      const arroz = await addRecipeWith(ws, 'Arroz', [
        ['Jitomate', '3', 'Pieza'],
        ['Arroz', '1', 'Taza'],
      ]);
      const plan = await ws.plans.accept(lunchAndDinner(sopa.uid, tacos.uid));
      const before = await listItems(ws, plan.uid);
      expect(readItems(before)).toEqual([
        '1 paquete de fideo',
        '3 piezas de jitomate',
        '12 piezas de rábano',
      ]);
      for (const item of before) await ws.shoppingLists.setChecked(item.uid, true);

      // Lunch changes: radishes stay, tomatoes go from 3 to 4, noodles are no longer needed…
      await ws.plans.setMeal(plan.uid, SLOT_LUNCH, arroz.uid);

      const after = await listItems(ws, plan.uid);
      expect(readItems(after)).toEqual([
        '1 taza de arroz',
        '4 piezas de jitomate',
        '12 piezas de rábano',
      ]);
      // Same product, same amount: same uid, still bought.
      const radishes = itemNamed(after, '12 piezas de rábano');
      expect(radishes).toMatchObject({
        uid: itemNamed(before, '12 piezas de rábano').uid,
        checked: true,
      });
      // The amount changed: to buy again, as a new product.
      const tomatoes = itemNamed(after, '4 piezas de jitomate');
      expect(tomatoes).toMatchObject({ checked: false, checkedAt: null });
      expect(tomatoes.uid).not.toBe(itemNamed(before, '3 piezas de jitomate').uid);
      expect(itemNamed(after, '1 taza de arroz').checked).toBe(false);
      // Nothing else is left on the device, and one PUT carries the whole list.
      expect(await allItems()).toHaveLength(3);
      const [op] = await queued('shopping-list');
      expect(op?.payload).toMatchObject({ items: [{}, {}, { checked: true }] });
      expect(await queued('shopping-list')).toHaveLength(1);
    });

    it('marks queued for products that disappear are dropped with them', async () => {
      const sopa = await addRecipeWith(ws, 'Sopa', [['Fideo', '1', 'Paquete']]);
      const plan = await ws.plans.accept(lunchAndDinner(sopa.uid, null));
      const [noodles] = await listItems(ws, plan.uid);
      await ws.shoppingLists.setChecked(noodles?.uid ?? '', true);
      expect(await queued('shopping-list-item')).toHaveLength(1);

      await ws.plans.setMeal(plan.uid, SLOT_LUNCH, null);

      expect(await listItems(ws, plan.uid)).toEqual([]);
      expect(await queued('shopping-list-item')).toEqual([]);
    });

    it('editing a recipe of the plan does not touch the list, but reports it as out of date', async () => {
      const sopa = await addRecipeWith(ws, 'Sopa', [['Fideo', '1', 'Paquete']]);
      const plan = await ws.plans.accept(lunchAndDinner(sopa.uid, null));
      expect(await ws.shoppingLists.isOutdated(plan.uid)).toBe(false);

      await ws.recipes.save(
        draft({
          name: 'Sopa',
          mealTypes: ['comida', 'cena'],
          ingredients: [line('Fideo', '2', 'Paquete')],
        }),
        { uid: sopa.uid },
      );

      expect(readItems(await listItems(ws, plan.uid))).toEqual(['1 paquete de fideo']);
      expect(await ws.shoppingLists.isOutdated(plan.uid)).toBe(true);

      await ws.shoppingLists.regenerate(plan.uid);

      expect(readItems(await listItems(ws, plan.uid))).toEqual(['2 paquetes de fideo']);
      expect(await ws.shoppingLists.isOutdated(plan.uid)).toBe(false);
    });

    it('observeOutdated follows the recipes of the plan', async () => {
      const sopa = await addRecipeWith(ws, 'Sopa', [['Fideo', '1', 'Paquete']]);
      const plan = await ws.plans.accept(lunchAndDinner(sopa.uid, null));
      const seen: boolean[] = [];
      const stop = ws.shoppingLists.observeOutdated(plan.uid, (value) => seen.push(value));

      await expect.poll(() => seen.at(-1)).toBe(false);
      await ws.recipes.remove(sopa.uid);
      await expect.poll(() => seen.at(-1)).toBe(true);
      await ws.shoppingLists.regenerate(plan.uid);
      await expect.poll(() => seen.at(-1)).toBe(false);
      stop();

      expect(await listItems(ws, plan.uid)).toEqual([]);
    });

    it('"regenerate" gives a list to a plan that has none (a plan from before lists existed)', async () => {
      const sopa = await addRecipeWith(ws, 'Sopa', [['Fideo', '1', 'Paquete']]);
      const plan = await ws.plans.accept(lunchAndDinner(sopa.uid, null));
      await ws.store.transaction(ws.shoppingLists.tables, (tx) =>
        ws.shoppingLists.removeForPlanWithin(tx, plan.uid),
      );
      expect(await ws.shoppingLists.forPlan(plan.uid)).toBeNull();
      expect(await ws.shoppingLists.isOutdated(plan.uid)).toBe(false);

      await ws.shoppingLists.regenerate(plan.uid);

      expect(readItems(await listItems(ws, plan.uid))).toEqual(['1 paquete de fideo']);
    });
  });

  describe('marking', () => {
    it('marks and unmarks on the device and queues the change', async () => {
      const sopa = await addRecipeWith(ws, 'Sopa', [['Fideo', '1', 'Paquete']]);
      const plan = await ws.plans.accept(lunchAndDinner(sopa.uid, null));
      const [item] = await listItems(ws, plan.uid);
      const uid = item?.uid ?? '';

      await ws.shoppingLists.setChecked(uid, true);

      const [marked] = await listItems(ws, plan.uid);
      expect(marked).toMatchObject({ checked: true, syncState: 'pending' });
      expect(marked?.checkedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
      expect(await queued('shopping-list-item')).toMatchObject([
        {
          uid,
          type: 'upsert',
          status: 'pending',
          payload: { listUid: item?.listUid, checked: true, checkedAt: marked?.checkedAt },
        },
      ]);

      await ws.shoppingLists.setChecked(uid, false);

      expect((await listItems(ws, plan.uid))[0]).toMatchObject({ checked: false });
    });

    it('several marks of one product waiting to be sent become the last one', async () => {
      const sopa = await addRecipeWith(ws, 'Sopa', [
        ['Fideo', '1', 'Paquete'],
        ['Sal', '1', 'Pizca'],
      ]);
      const plan = await ws.plans.accept(lunchAndDinner(sopa.uid, null));
      const [noodles, salt] = await listItems(ws, plan.uid);

      await ws.shoppingLists.setChecked(noodles?.uid ?? '', true);
      await ws.shoppingLists.setChecked(noodles?.uid ?? '', false);
      await ws.shoppingLists.setChecked(noodles?.uid ?? '', true);
      await ws.shoppingLists.setChecked(salt?.uid ?? '', true);

      const marks = await queued('shopping-list-item');
      expect(marks.map((op) => [op.uid, (op.payload as { checked: boolean }).checked])).toEqual([
        [noodles?.uid, true],
        [salt?.uid, true],
      ]);
      const last = (await listItems(ws, plan.uid))[0];
      expect((marks[0]?.payload as { checkedAt: string }).checkedAt).toBe(last?.checkedAt);
    });

    it('marking what is already marked, or a product that is gone, does nothing', async () => {
      const sopa = await addRecipeWith(ws, 'Sopa', [['Fideo', '1', 'Paquete']]);
      const plan = await ws.plans.accept(lunchAndDinner(sopa.uid, null));
      const [item] = await listItems(ws, plan.uid);

      await ws.shoppingLists.setChecked(item?.uid ?? '', false);
      await ws.shoppingLists.setChecked('00000000-0000-4000-8000-00000000dead', true);

      expect(await queued('shopping-list-item')).toEqual([]);
    });
  });

  describe('deleting the plan', () => {
    it('takes the list, its products and everything queued for them off the device', async () => {
      const sopa = await addRecipeWith(ws, 'Sopa', [['Fideo', '1', 'Paquete']]);
      const kept = await ws.plans.accept(lunchAndDinner(sopa.uid, null, { name: 'Se queda' }));
      const plan = await ws.plans.accept(lunchAndDinner(sopa.uid, sopa.uid));
      await ws.engine.runCycle();
      const [item] = await listItems(ws, plan.uid);
      await ws.shoppingLists.setChecked(item?.uid ?? '', true);
      await ws.plans.setMeal(plan.uid, SLOT_DINNER, null);

      await ws.plans.remove(plan.uid);

      expect(await ws.shoppingLists.forPlan(plan.uid)).toBeNull();
      expect((await lists()).map((list) => list.planUid)).toEqual([kept.uid]);
      expect((await allItems()).every((row) => row.listUid !== item?.listUid)).toBe(true);
      // Only the deletion of the plan travels: the server removes the list itself.
      expect((await ws.outbox()).map((op) => [op.entity, op.type])).toEqual([
        ['pantry-plan', 'delete'],
      ]);
      // The other plan keeps its list.
      expect(readItems(await listItems(ws, kept.uid))).toEqual(['1 paquete de fideo']);
    });

    it('a plan that never reached the server disappears with its list and nothing is sent', async () => {
      const plan = await ws.plans.accept(lunchAndDinner(null, null));

      await ws.plans.remove(plan.uid);

      expect(await lists()).toEqual([]);
      expect(await ws.outbox()).toEqual([]);
    });
  });

  describe('live reads', () => {
    it('observeForPlan emits null without a list and the list with its products in order', async () => {
      const seen: Array<PlanShoppingList | null> = [];
      const sopa = await addRecipeWith(ws, 'Sopa', [
        ['Sal', '1', 'Pizca'],
        ['Fideo', '1', 'Paquete'],
      ]);
      const other = await ws.plans.accept(lunchAndDinner(sopa.uid, sopa.uid, { name: 'Otro' }));
      const stop = ws.shoppingLists.observeForPlan('plan-to-come', (value) => seen.push(value));
      await expect.poll(() => seen.length).toBeGreaterThan(0);
      expect(seen.at(-1)).toBeNull();
      stop();

      const live: Array<PlanShoppingList | null> = [];
      const stopLive = ws.shoppingLists.observeForPlan(other.uid, (value) => live.push(value));
      await expect.poll(() => live.at(-1)?.items.length).toBe(2);
      expect(readItems(live.at(-1)?.items ?? [])).toEqual([
        '2 paquetes de fideo',
        '2 pizcas de sal',
      ]);

      const first = live.at(-1)?.items[0];
      await ws.shoppingLists.setChecked(first?.uid ?? '', true);
      await expect.poll(() => live.at(-1)?.items[0]?.checked).toBe(true);
      stopLive();
    });

    it('observeProgress counts bought and total products per plan', async () => {
      const sopa = await addRecipeWith(ws, 'Sopa', [
        ['Sal', '1', 'Pizca'],
        ['Fideo', '1', 'Paquete'],
      ]);
      const plan = await ws.plans.accept(lunchAndDinner(sopa.uid, null));
      const empty = await ws.plans.accept(lunchAndDinner(null, null, { name: 'Vacío' }));
      const [item] = await listItems(ws, plan.uid);
      await ws.shoppingLists.setChecked(item?.uid ?? '', true);
      let progress = new Map<string, { checked: number; total: number }>();
      const stop = ws.shoppingLists.observeProgress((value) => {
        progress = value;
      });

      await expect.poll(() => progress.get(plan.uid)).toEqual({ checked: 1, total: 2 });
      expect(progress.get(empty.uid)).toEqual({ checked: 0, total: 0 });
      stop();
    });
  });

  describe('pantry review', () => {
    const amount = (text: string): Quantity => {
      const parsed = parseQuantity(text);
      if (!parsed.ok) throw new Error(text);
      return parsed.value;
    };
    /** The example of the request: eggs, oil and ham. */
    const omelettePlan = async () => {
      const omelette = await addRecipeWith(ws, 'Omelette', [
        ['Huevo', '6', 'Pieza'],
        ['Aceite', '1', 'Litro'],
        ['Jamón', '1/2', 'Kilogramo', 'Súper'],
      ]);
      const plan = await ws.plans.accept(lunchAndDinner(omelette.uid, null));
      return { omelette, plan };
    };

    it('"No lo necesito" excludes a product, keeps it in the list and queues the list', async () => {
      const { plan } = await omelettePlan();
      const oil = itemNamed(await listItems(ws, plan.uid), '1 l de aceite vegetal');

      await ws.shoppingLists.setExcluded(plan.uid, oil.uid, true);

      const items = await listItems(ws, plan.uid);
      expect(itemNamed(items, '1 l de aceite vegetal')).toMatchObject({
        uid: oil.uid,
        excluded: true,
      });
      expect(items.filter((item) => item.excluded)).toHaveLength(1);
      const [op] = await queued('shopping-list');
      expect(op?.payload).toMatchObject({
        items: expect.arrayContaining([
          expect.objectContaining({ uid: oil.uid, excluded: true, origin: 'recipes' }),
        ]),
      });
      // Taken back: it is to buy again.
      await ws.shoppingLists.setExcluded(plan.uid, oil.uid, false);
      expect(itemNamed(await listItems(ws, plan.uid), '1 l de aceite vegetal').excluded).toBe(
        false,
      );
    });

    it('adds a product by hand, creating an ingredient the catalog does not have', async () => {
      const { plan } = await omelettePlan();

      const uid = await ws.shoppingLists.addManual(plan.uid, {
        ingredient: { name: 'Pimienta de Tabasco' },
        quantity: amount('50'),
        unit: { name: 'Gramo' },
        store: { name: 'Mercado' },
      });

      const items = await listItems(ws, plan.uid);
      const pepper = itemNamed(items, '50 g de pimienta de tabasco');
      expect(pepper).toMatchObject({
        uid,
        origin: 'manual',
        excluded: false,
        sources: [],
        storeName: 'Mercado',
        checked: false,
      });
      // In its store, which sorts before "Súper"; the list stays grouped.
      expect(items.map((item) => item.storeName)).toEqual(['Mercado', 'Súper', null, null]);
      expect(items.map((item) => item.sortOrder)).toEqual([0, 1, 2, 3]);
      // The new ingredient is the user's, queued before the list.
      const created = await ws.ingredients.findByName('Pimienta de Tabasco');
      expect(created).toMatchObject({ uid: pepper.ingredientUid, scope: 'custom' });
      expect((await ws.outbox()).map((op) => op.entity)).toEqual(
        expect.arrayContaining(['ingredient', 'store', 'shopping-list']),
      );
    });

    it('a product added by hand is marked like any other and survives a change of the plan', async () => {
      const { plan } = await omelettePlan();
      const tacos = await addRecipeWith(ws, 'Tacos', [['Tortilla', '10', 'Pieza']]);
      const uid = await ws.shoppingLists.addManual(plan.uid, {
        ingredient: { name: 'Pimienta' },
        quantity: amount('50'),
        unit: { name: 'Gramo' },
        store: null,
      });
      await ws.shoppingLists.setChecked(uid, true);
      const oil = itemNamed(await listItems(ws, plan.uid), '1 l de aceite vegetal');
      await ws.shoppingLists.setExcluded(plan.uid, oil.uid, true);

      await ws.plans.setMeal(plan.uid, SLOT_DINNER, tacos.uid);

      const items = await listItems(ws, plan.uid);
      expect(itemNamed(items, '50 g de pimienta negra')).toMatchObject({ uid, checked: true });
      expect(itemNamed(items, '1 l de aceite vegetal')).toMatchObject({ excluded: true });
      expect(itemNamed(items, '10 piezas de tortilla de maíz').excluded).toBe(false);
      // Neither makes the list look out of date.
      expect(await ws.shoppingLists.isOutdated(plan.uid)).toBe(false);
    });

    it('editing a product added by hand keeps it while it is the same amount; otherwise it is new', async () => {
      const { plan } = await omelettePlan();
      const input = {
        ingredient: { name: 'Pimienta' },
        quantity: amount('50'),
        unit: { name: 'Gramo' },
        store: null,
      };
      const uid = await ws.shoppingLists.addManual(plan.uid, input);
      await ws.shoppingLists.setChecked(uid, true);

      // 1/20 kg is still 50 g: only the store changes.
      await ws.shoppingLists.updateManual(plan.uid, uid, {
        ...input,
        quantity: amount('1/20'),
        unit: { name: 'Kilogramo' },
        store: { name: 'Súper' },
      });
      let items = await listItems(ws, plan.uid);
      expect(items.filter((item) => item.origin === 'manual')).toMatchObject([
        { uid, checked: true, storeName: 'Súper', unitName: 'kg' },
      ]);

      await ws.shoppingLists.updateManual(plan.uid, uid, { ...input, quantity: amount('100') });
      items = await listItems(ws, plan.uid);
      const [changed] = items.filter((item) => item.origin === 'manual');
      expect(changed).toMatchObject({ checked: false, quantity: { num: 100, den: 1 } });
      expect(changed?.uid).not.toBe(uid);
    });

    it('deletes a product added by hand and puts it back to undo', async () => {
      const { plan } = await omelettePlan();
      const uid = await ws.shoppingLists.addManual(plan.uid, {
        ingredient: { name: 'Pimienta' },
        quantity: amount('50'),
        unit: { name: 'Gramo' },
        store: null,
      });
      const added = itemNamed(await listItems(ws, plan.uid), '50 g de pimienta negra');

      await ws.shoppingLists.removeManual(plan.uid, uid);
      expect(readItems(await listItems(ws, plan.uid))).not.toContain('50 g de pimienta negra');
      // A product of the recipes is not deleted this way.
      const eggs = itemNamed(await listItems(ws, plan.uid), '6 piezas de huevo');
      await ws.shoppingLists.removeManual(plan.uid, eggs.uid);
      expect(readItems(await listItems(ws, plan.uid))).toContain('6 piezas de huevo');

      await ws.shoppingLists.restoreManual(plan.uid, added);
      expect(itemNamed(await listItems(ws, plan.uid), '50 g de pimienta negra').uid).toBe(uid);
    });

    it('a plan without a list cannot be reviewed', async () => {
      await expect(
        ws.shoppingLists.setExcluded('00000000-0000-4000-8000-000000000000', 'x', true),
      ).rejects.toBeInstanceOf(ShoppingListNotFoundError);
    });

    it('progress leaves out what is already at home and counts what was added by hand', async () => {
      const { plan } = await omelettePlan();
      const oil = itemNamed(await listItems(ws, plan.uid), '1 l de aceite vegetal');
      await ws.shoppingLists.setExcluded(plan.uid, oil.uid, true);
      const uid = await ws.shoppingLists.addManual(plan.uid, {
        ingredient: { name: 'Pimienta' },
        quantity: amount('50'),
        unit: { name: 'Gramo' },
        store: null,
      });
      await ws.shoppingLists.setChecked(uid, true);
      let progress = new Map<string, { checked: number; total: number }>();
      const stop = ws.shoppingLists.observeProgress((value) => {
        progress = value;
      });

      await expect.poll(() => progress.get(plan.uid)).toEqual({ checked: 1, total: 3 });
      stop();
    });

    it('products stored before the review read as products of the recipes, not excluded', async () => {
      const { plan } = await omelettePlan();
      const [first] = await listItems(ws, plan.uid);
      const { origin: _origin, excluded: _excluded, ...old } = first as LocalShoppingItem;
      await ws.store.put('shoppingListItems', old);

      await ws.shoppingLists.setExcluded(plan.uid, first?.uid ?? '', true);

      const items = await listItems(ws, plan.uid);
      expect(items.every((item) => item.origin === 'recipes')).toBe(true);
      expect(items.find((item) => item.uid === first?.uid)?.excluded).toBe(true);
    });
  });
});
