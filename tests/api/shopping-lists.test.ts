/**
 * Shopping lists (API_SPECIFICATION §7, TASKS 5.3): saving and regenerating a
 * list with its products, the mark of a product (latest `checkedAt` wins),
 * what travels in the change feed, the cascade when the plan is deleted and,
 * above all, that nobody reaches the lists and products of somebody else.
 */
import { SHOPPING_LIST_LIMITS } from '@despensa/shared';
import {
  shoppingListItemSchema,
  shoppingListSchema,
  shoppingListWithItemsSchema,
} from '@despensa/validation';
import type { ShoppingList, ShoppingListItem } from '@despensa/types';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  ISO_RE,
  allChanges,
  call,
  createUser,
  detailPaths,
  expectError,
  lastSeq,
  type TestUser,
} from '../support/api';
import { uuid } from '../support/ids';
import { createPlan, deletePlan, meal } from '../support/plans';
import { changesOf, createRecipe, deleteResource } from '../support/recipes';
import {
  ITEM_KEYS,
  LIST_KEYS,
  LIST_WITH_ITEMS_KEYS,
  PLAN_DAY,
  SOURCE_KEYS,
  at,
  createKitchen,
  createList,
  feedByUid,
  itemData,
  listData,
  manualItemData,
  mark,
  patchItem,
  putList,
  source,
  type Kitchen,
} from '../support/shopping';

let shopper: TestUser;
let other: TestUser;
/** A recipe and a plan of `shopper`, shared by the tests that only read them. */
let kitchen: Kitchen;

beforeAll(async () => {
  [shopper, other] = await Promise.all([createUser('ListOwner'), createUser('ListOther')]);
  kitchen = await createKitchen(shopper.jwt);
});

/** A fresh plan of `shopper` on the shared recipe: one live list fits in each plan. */
const newPlan = (token = shopper.jwt, recipeUid = kitchen.recipe.uid) =>
  createPlan(token, { meals: [meal(PLAN_DAY, 'comida', recipeUid)] });

const item = (overrides: Record<string, unknown> = {}) => itemData(kitchen.recipe, overrides);

function nth<T>(list: readonly T[], index: number): T {
  const value = list[index];
  if (value === undefined) throw new Error(`Nothing at position ${index}`);
  return value;
}

describe('PUT /shopping-lists/:uid', () => {
  it('creates the list with its products, in the documented shape', async () => {
    const plan = await newPlan();
    const before = await lastSeq(shopper.jwt);
    const storeUid = uuid();
    const second = item({
      ingredientName: '  Pollo  ',
      quantity: { num: 6, den: 4 },
      storeUid,
      storeName: 'Mercado',
      checked: true,
      checkedAt: at(5),
      sortOrder: 2,
      sources: [
        source(kitchen.recipe),
        source(kitchen.recipe, { quantityText: '2', unitName: 'Pieza' }),
      ],
    });
    const first = item({ sortOrder: 1 });
    const response = await putList(shopper.jwt, listData(plan.uid, [second, first]));

    expect(response.status).toBe(201);
    expect(response.body.meta).toBeUndefined();
    const list = response.body.data;
    expect(() => shoppingListWithItemsSchema.strict().parse(list)).not.toThrow();
    expect(Object.keys(list).sort()).toEqual(LIST_WITH_ITEMS_KEYS);
    expect(list).toMatchObject({
      uid: response.uid,
      version: 1,
      deletedAt: null,
      planUid: plan.uid,
      generatedAt: at(0),
    });
    expect(list.updatedAt).toMatch(ISO_RE);

    // By sortOrder, not in the order of the request.
    expect(list.items.map((product) => product.uid)).toEqual([first.uid, second.uid]);
    for (const product of list.items) {
      expect(Object.keys(product).sort()).toEqual(ITEM_KEYS);
      expect(product).toMatchObject({ listUid: list.uid, version: 1, deletedAt: null });
      for (const origin of product.sources) expect(Object.keys(origin).sort()).toEqual(SOURCE_KEYS);
    }
    expect(list.items[0]).toMatchObject({
      ingredientUid: first.ingredientUid,
      ingredientName: 'Arroz',
      quantity: { num: 3, den: 2 },
      unitUid: first.unitUid,
      unitName: 'Taza',
      storeUid: null,
      storeName: null,
      checked: false,
      checkedAt: null,
      sortOrder: 1,
      sources: [source(kitchen.recipe)],
    });
    expect(list.items[1]).toMatchObject({
      ingredientName: 'Pollo',
      // Stored as a reduced fraction.
      quantity: { num: 3, den: 2 },
      storeUid,
      storeName: 'Mercado',
      checked: true,
      checkedAt: at(5),
      sortOrder: 2,
    });
    expect(list.items[1]?.sources).toHaveLength(2);

    // The header and each product take one sequence number.
    expect(await lastSeq(shopper.jwt)).toBe(before + 3);
  });

  it('accepts a list without products', async () => {
    const plan = await newPlan();
    const response = await putList(shopper.jwt, listData(plan.uid, []));

    expect(response.status).toBe(201);
    expect(response.body.data.items).toEqual([]);
  });

  it('regenerating keeps the marks by uid, removes what is missing and creates what is new', async () => {
    const plan = await newPlan();
    const kept = item({ sortOrder: 0, checked: true, checkedAt: at(10) });
    const same = item({ sortOrder: 1, ingredientName: 'Frijol' });
    const gone = item({ sortOrder: 2, ingredientName: 'Sal' });
    const list = await createList(shopper.jwt, plan.uid, [kept, same, gone]);
    const cursor = await lastSeq(shopper.jwt);

    const added = item({ sortOrder: 3, ingredientName: 'Cebolla' });
    const response = await putList(
      shopper.jwt,
      listData(
        plan.uid,
        [
          // New amount; the mark is not sent, so the stored one stays.
          { ...kept, quantity: { num: 5, den: 1 }, checked: false, checkedAt: null },
          same,
          added,
        ],
        { generatedAt: at(60) },
      ),
      { uid: list.uid, baseVersion: 1 },
    );

    expect(response.status).toBe(200);
    const regenerated = response.body.data;
    expect(regenerated).toMatchObject({ uid: list.uid, version: 2, generatedAt: at(60) });
    expect(regenerated.items.map((product) => product.uid)).toEqual([
      kept.uid,
      same.uid,
      added.uid,
    ]);
    expect(regenerated.items[0]).toMatchObject({
      version: 2,
      quantity: { num: 5, den: 1 },
      checked: true,
      checkedAt: at(10),
    });
    // Nothing of it changed: same record as before, version included.
    expect(regenerated.items[1]).toEqual(list.items[1]);
    expect(regenerated.items[2]).toMatchObject({ version: 1, ingredientName: 'Cebolla' });

    // Header, rewritten product, new product and removed product: four numbers.
    const { changes } = await allChanges(shopper.jwt, 200, cursor);
    expect(await lastSeq(shopper.jwt)).toBe(cursor + 4);
    expect(changes.map((change) => change.uid).sort()).toEqual(
      [list.uid, kept.uid, added.uid, gone.uid].sort(),
    );
    const removal = changes.find((change) => change.uid === gone.uid);
    expect(removal).toMatchObject({ entity: 'shopping-list-item', version: 2, record: null });
    expect(removal?.deletedAt).toMatch(ISO_RE);
  });

  it('a regeneration identical to what is stored only moves the header', async () => {
    const plan = await newPlan();
    const products = [
      item({ sortOrder: 0 }),
      item({ sortOrder: 1, checked: true, checkedAt: at(1) }),
    ];
    const list = await createList(shopper.jwt, plan.uid, products);
    const cursor = await lastSeq(shopper.jwt);

    const response = await putList(shopper.jwt, listData(plan.uid, products), {
      uid: list.uid,
      baseVersion: 1,
    });

    expect(response.status).toBe(200);
    expect(response.body.data.version).toBe(2);
    expect(response.body.data.items).toEqual(list.items);
    const { changes } = await allChanges(shopper.jwt, 200, cursor);
    expect(changes.map((change) => [change.entity, change.uid])).toEqual([
      ['shopping-list', list.uid],
    ]);
  });

  it('between the stored mark and the sent one, the latest checkedAt wins', async () => {
    const plan = await newPlan();
    const product = item({ checked: true, checkedAt: at(20) });
    const list = await createList(shopper.jwt, plan.uid, [product]);

    const regenerate = async (baseVersion: number, sent: Record<string, unknown>) => {
      const response = await putList(shopper.jwt, listData(plan.uid, [{ ...product, ...sent }]), {
        uid: list.uid,
        baseVersion,
      });
      expect(response.status).toBe(200);
      return response.body.data.items[0];
    };

    // Older than the stored mark: ignored, and the product is not rewritten.
    expect(await regenerate(1, mark(false, 10))).toMatchObject({
      checked: true,
      checkedAt: at(20),
      version: 1,
    });
    // Newer: applied.
    expect(await regenerate(2, mark(false, 30))).toMatchObject({
      checked: false,
      checkedAt: at(30),
      version: 2,
    });
    // Same instant: the stored one stays.
    expect(await regenerate(3, mark(true, 30))).toMatchObject({
      checked: false,
      checkedAt: at(30),
      version: 2,
    });
    // A mark without a date never replaces a stored one.
    expect(await regenerate(4, { checked: true, checkedAt: null })).toMatchObject({
      checked: false,
      checkedAt: at(30),
      version: 2,
    });
  });

  it('a product removed by one regeneration comes back with its uid in a later one', async () => {
    const plan = await newPlan();
    const product = item({ checked: true, checkedAt: at(3) });
    const list = await createList(shopper.jwt, plan.uid, [product]);

    const emptied = await putList(shopper.jwt, listData(plan.uid, []), {
      uid: list.uid,
      baseVersion: 1,
    });
    expect(emptied.body.data.items).toEqual([]);

    const back = await putList(shopper.jwt, listData(plan.uid, [product]), {
      uid: list.uid,
      baseVersion: 2,
    });
    expect(back.status).toBe(200);
    expect(back.body.data.items).toHaveLength(1);
    expect(back.body.data.items[0]).toMatchObject({
      uid: product.uid,
      version: 3,
      deletedAt: null,
      checked: true,
      checkedAt: at(3),
    });
  });

  it('repeating the same operation answers the same list without writing', async () => {
    const plan = await newPlan();
    const data = listData(plan.uid, [item()]);
    const first = await putList(shopper.jwt, data);
    const cursor = await lastSeq(shopper.jwt);

    const again = await putList(shopper.jwt, data, { uid: first.uid, opId: first.opId });

    expect(first.status).toBe(201);
    expect(again.status).toBe(200);
    expect(again.body.data).toEqual(first.body.data);
    expect(await lastSeq(shopper.jwt)).toBe(cursor);
  });

  it('the same operation sent twice at once creates one list', async () => {
    const plan = await newPlan();
    const data = listData(plan.uid, [item(), item({ sortOrder: 1 })]);
    const uid = uuid();
    const opId = uuid();
    const cursor = await lastSeq(shopper.jwt);

    const responses = await Promise.all([
      putList(shopper.jwt, data, { uid, opId }),
      putList(shopper.jwt, data, { uid, opId }),
    ]);

    expect(responses.map((response) => response.status).sort()).toEqual([200, 201]);
    expect(responses[0].body.data).toEqual(responses[1].body.data);
    expect(await lastSeq(shopper.jwt)).toBe(cursor + 3);
  });

  it('answers 409 with the current header when the base version is stale', async () => {
    const plan = await newPlan();
    const product = item();
    const list = await createList(shopper.jwt, plan.uid, [product]);
    const cursor = await lastSeq(shopper.jwt);

    const stale = await putList(shopper.jwt, listData(plan.uid, []), {
      uid: list.uid,
      baseVersion: 7,
    });

    const error = expectError(stale, 409, 'VERSION_CONFLICT');
    const { current } = error.details as { current: ShoppingList };
    expect(Object.keys(current).sort()).toEqual(LIST_KEYS);
    expect(current).toMatchObject({ uid: list.uid, version: 1, planUid: plan.uid });
    // Nothing was written: the product is still there.
    expect(await lastSeq(shopper.jwt)).toBe(cursor);
    expect((await feedByUid(shopper.jwt)).get(product.uid)?.record).not.toBeNull();
  });

  it('needs the idempotency key and a known uid when it claims a version', async () => {
    const data = listData(kitchen.plan.uid, []);
    expectError(await putList(shopper.jwt, data, { opId: null }), 400, 'BAD_REQUEST');
    expectError(await putList(shopper.jwt, data, { baseVersion: 3 }), 404, 'NOT_FOUND');
    expectError(await putList(shopper.jwt, data, { uid: 'not-a-uuid' }), 404, 'NOT_FOUND');
  });
});

describe('validation of a list', () => {
  const invalid: [string, (planUid: string) => unknown, string[]][] = [
    ['no plan', () => ({ generatedAt: at(0), items: [] }), ['planUid']],
    ['a plan that is not a uuid', () => listData('plan-1'), ['planUid']],
    ['no generation time', (plan) => ({ planUid: plan, items: [] }), ['generatedAt']],
    [
      'a generation time that is not a timestamp',
      (plan) => listData(plan, [], { generatedAt: '2026-12-10' }),
      ['generatedAt'],
    ],
    ['no products', (plan) => ({ planUid: plan, generatedAt: at(0) }), ['items']],
    [
      'more products than a list holds',
      (plan) =>
        listData(
          plan,
          Array.from({ length: SHOPPING_LIST_LIMITS.itemsMax + 1 }, (_, index) => ({
            ...item({ sortOrder: index }),
            sources: [{ ...source(kitchen.recipe), recipeName: 'A' }],
          })),
        ),
      ['items'],
    ],
    [
      'an amount of zero',
      (plan) => listData(plan, [item({ quantity: { num: 0, den: 1 } })]),
      ['items.0.quantity.num'],
    ],
    [
      'a product without origin',
      (plan) => listData(plan, [item({ sources: [] })]),
      ['items.0.sources'],
    ],
    [
      'a product of the recipes that says so and has no origin',
      (plan) => listData(plan, [item({ origin: 'recipes', sources: [] })]),
      ['items.0.sources'],
    ],
    [
      'a product added by hand that carries recipe origins',
      (plan) => listData(plan, [manualItemData({ sources: [source(kitchen.recipe)] })]),
      ['items.0.sources'],
    ],
    [
      'an unknown origin',
      (plan) => listData(plan, [item({ origin: 'pantry' })]),
      ['items.0.origin'],
    ],
    [
      'an exclusion that is not a boolean',
      (plan) => listData(plan, [item({ excluded: 'yes' })]),
      ['items.0.excluded'],
    ],
    [
      'a product without ingredient name',
      (plan) => listData(plan, [item({ ingredientName: '   ' })]),
      ['items.0.ingredientName'],
    ],
    [
      'a store with identifier and no name',
      (plan) => listData(plan, [item({ storeUid: uuid(), storeName: null })]),
      ['items.0.storeName'],
    ],
    [
      'a mark time that is not a timestamp',
      (plan) => listData(plan, [item({ checked: true, checkedAt: 'ayer' })]),
      ['items.0.checkedAt'],
    ],
    [
      'a negative order',
      (plan) => listData(plan, [item({ sortOrder: -1 })]),
      ['items.0.sortOrder'],
    ],
    [
      'an origin whose recipe is not a uuid',
      (plan) => listData(plan, [item({ sources: [source({ uid: 'x', name: 'Sopa' })] })]),
      ['items.0.sources.0.recipeUid'],
    ],
    [
      'two products with the same uid',
      (plan) => {
        const product = item();
        return listData(plan, [product, { ...item({ sortOrder: 1 }), uid: product.uid }]);
      },
      ['items.1.uid'],
    ],
  ];

  it.each(invalid)('refuses %s', async (_name, build, paths) => {
    const cursor = await lastSeq(shopper.jwt);
    const response = await putList(shopper.jwt, build(kitchen.plan.uid));

    expectError(response, 422, 'VALIDATION_ERROR');
    expect(detailPaths(response)).toEqual(paths);
    expect(await lastSeq(shopper.jwt)).toBe(cursor);
  });

  it('refuses a body without data or base version', async () => {
    const response = await call('PUT', `/shopping-lists/${uuid()}`, {
      token: shopper.jwt,
      opId: uuid(),
      body: {},
    });
    expectError(response, 422, 'VALIDATION_ERROR');
    expect(detailPaths(response)).toEqual(['baseVersion', 'data']);
  });

  it('a list cannot move to another plan', async () => {
    const [plan, another] = await Promise.all([newPlan(), newPlan()]);
    const list = await createList(shopper.jwt, plan.uid, []);

    const response = await putList(shopper.jwt, listData(another.uid, []), {
      uid: list.uid,
      baseVersion: 1,
    });

    expectError(response, 422, 'VALIDATION_ERROR');
    expect(detailPaths(response)).toEqual(['planUid']);
  });
});

describe('the plan and the recipes a list points at', () => {
  it('a plan that does not exist, a deleted one and one of somebody else get the same 422', async () => {
    const theirs = await createKitchen(other.jwt, 'Mole de la otra casa');
    const deleted = await newPlan();
    expect((await deletePlan(shopper.jwt, deleted.uid, deleted.version)).status).toBe(204);
    const cursor = await lastSeq(shopper.jwt);

    const responses = await Promise.all(
      [uuid(), deleted.uid, theirs.plan.uid].map((planUid) =>
        putList(shopper.jwt, listData(planUid, [itemData(theirs.recipe)])),
      ),
    );

    for (const response of responses) {
      expectError(response, 422, 'REFERENCE_NOT_FOUND');
      expect(detailPaths(response)).toEqual(['planUid']);
      expect(response.text).not.toContain('Mole');
      // Byte for byte the same answer: nothing tells the three cases apart.
      expect(response.body).toEqual(responses[0]?.body);
    }
    expect(await lastSeq(shopper.jwt)).toBe(cursor);
  });

  it('refuses an origin whose recipe is not in the plan, own or not', async () => {
    const [plan, mine, theirs] = await Promise.all([
      newPlan(),
      createRecipe(shopper.jwt, { name: 'Receta fuera del plan' }),
      createRecipe(other.jwt, { name: 'Receta privada ajena' }),
    ]);
    const cursor = await lastSeq(shopper.jwt);

    const response = await putList(
      shopper.jwt,
      listData(plan.uid, [
        item({ sortOrder: 0 }),
        item({ sortOrder: 1, sources: [source(kitchen.recipe), source(mine)] }),
        item({ sortOrder: 2, sources: [source(theirs)] }),
        item({ sortOrder: 3, sources: [source({ uid: uuid(), name: 'Inventada' })] }),
      ]),
    );

    const error = expectError(response, 422, 'REFERENCE_NOT_FOUND');
    expect(detailPaths(response)).toEqual([
      'items.1.sources.1.recipeUid',
      'items.2.sources.0.recipeUid',
      'items.3.sources.0.recipeUid',
    ]);
    // One wording for the three, so an existing recipe of somebody else is not revealed.
    const messages = (error.details as { message: string }[]).map((detail) => detail.message);
    expect(new Set(messages).size).toBe(1);
    expect(await lastSeq(shopper.jwt)).toBe(cursor);
  });

  it('a recipe deleted after it was planned is still a valid origin', async () => {
    const recipe = await createRecipe(shopper.jwt, { name: 'Caldo que se va a borrar' });
    const plan = await newPlan(shopper.jwt, recipe.uid);
    expect((await deleteResource('recipes', shopper.jwt, recipe.uid, recipe.version)).status).toBe(
      204,
    );

    const response = await putList(shopper.jwt, listData(plan.uid, [itemData(recipe)]));

    expect(response.status).toBe(201);
    expect(response.body.data.items[0]?.sources[0]).toMatchObject({
      recipeUid: recipe.uid,
      recipeName: 'Caldo que se va a borrar',
    });
  });

  it('does not recompute the amounts: what the client summed is what is stored', async () => {
    const plan = await newPlan();
    const response = await putList(
      shopper.jwt,
      listData(plan.uid, [
        item({ quantity: { num: 99, den: 1 }, sources: [source(kitchen.recipe)] }),
      ]),
    );

    expect(response.status).toBe(201);
    expect(response.body.data.items[0]?.quantity).toEqual({ num: 99, den: 1 });
  });
});

describe('reviewing the pantry: products added by hand and excluded ones', () => {
  it('creates a list with a product added by hand and an excluded one', async () => {
    const plan = await newPlan();
    const oil = item({ ingredientName: 'Aceite', excluded: true, sortOrder: 0 });
    const pepper = manualItemData({ sortOrder: 1 });
    const before = await lastSeq(shopper.jwt);

    const response = await putList(shopper.jwt, listData(plan.uid, [oil, pepper]));

    expect(response.status).toBe(201);
    const list = response.body.data;
    expect(() => shoppingListWithItemsSchema.strict().parse(list)).not.toThrow();
    for (const product of list.items) expect(Object.keys(product).sort()).toEqual(ITEM_KEYS);
    expect(list.items[0]).toMatchObject({
      uid: oil.uid,
      origin: 'recipes',
      excluded: true,
      sources: [source(kitchen.recipe)],
    });
    expect(list.items[1]).toMatchObject({
      uid: pepper.uid,
      ingredientName: 'Pimienta',
      quantity: { num: 50, den: 1 },
      unitName: 'Gramo',
      origin: 'manual',
      excluded: false,
      sources: [],
      version: 1,
    });

    // Both travel in the feed as the write returned them.
    expect(await lastSeq(shopper.jwt)).toBe(before + 3);
    const feed = await feedByUid(shopper.jwt, before);
    expect(feed.get(oil.uid)?.record).toEqual(list.items[0]);
    expect(feed.get(pepper.uid)?.record).toEqual(list.items[1]);
  });

  it('a client that does not send the new fields gets a product of the recipes, not excluded', async () => {
    const plan = await newPlan();
    const product = item();
    expect(product).not.toHaveProperty('origin');
    expect(product).not.toHaveProperty('excluded');

    const list = await createList(shopper.jwt, plan.uid, [product]);

    expect(list.items[0]).toMatchObject({ origin: 'recipes', excluded: false });
  });

  it('excluding and including a product again are new versions that travel in the feed', async () => {
    const plan = await newPlan();
    const oil = item({ ingredientName: 'Aceite', excluded: false });
    const rice = item({ sortOrder: 1 });
    const list = await createList(shopper.jwt, plan.uid, [oil, rice]);

    const regenerate = async (baseVersion: number, excluded: boolean) => {
      const cursor = await lastSeq(shopper.jwt);
      const response = await putList(
        shopper.jwt,
        listData(plan.uid, [{ ...oil, excluded }, rice]),
        { uid: list.uid, baseVersion },
      );
      expect(response.status).toBe(200);
      const { changes } = await allChanges(shopper.jwt, 200, cursor);
      return { items: response.body.data.items, changes };
    };

    const excluded = await regenerate(1, true);
    expect(excluded.items[0]).toMatchObject({ uid: oil.uid, excluded: true, version: 2 });
    // The other product did not change: same record, no entry in the feed.
    expect(excluded.items[1]).toEqual(list.items[1]);
    expect(excluded.changes.map((change) => change.uid).sort()).toEqual([list.uid, oil.uid].sort());
    expect(excluded.changes.find((change) => change.uid === oil.uid)?.record).toEqual(
      excluded.items[0],
    );

    // Sending the same exclusion again writes no product.
    const same = await regenerate(2, true);
    expect(same.items[0]).toEqual(excluded.items[0]);
    expect(same.changes.map((change) => change.uid)).toEqual([list.uid]);

    const included = await regenerate(3, false);
    expect(included.items[0]).toMatchObject({ excluded: false, version: 3 });
    expect(included.changes.find((change) => change.uid === oil.uid)?.record).toEqual(
      included.items[0],
    );
  });

  it('adding a product by hand to a list, or turning one into it, writes only that product', async () => {
    const plan = await newPlan();
    const rice = item();
    const salt = item({ ingredientName: 'Sal', sortOrder: 1 });
    const list = await createList(shopper.jwt, plan.uid, [rice, salt]);
    const cursor = await lastSeq(shopper.jwt);

    const pepper = manualItemData({ sortOrder: 2 });
    const response = await putList(
      shopper.jwt,
      listData(plan.uid, [rice, { ...salt, origin: 'manual', sources: [] }, pepper]),
      { uid: list.uid, baseVersion: 1 },
    );

    expect(response.status).toBe(200);
    const items = response.body.data.items;
    expect(items[0]).toEqual(list.items[0]);
    expect(items[1]).toMatchObject({ uid: salt.uid, origin: 'manual', sources: [], version: 2 });
    expect(items[2]).toMatchObject({ uid: pepper.uid, origin: 'manual', version: 1 });
    const { changes } = await allChanges(shopper.jwt, 200, cursor);
    expect(changes.map((change) => change.uid).sort()).toEqual(
      [list.uid, salt.uid, pepper.uid].sort(),
    );

    // A regeneration that keeps the product added by hand leaves it untouched.
    const again = await putList(
      shopper.jwt,
      listData(plan.uid, [rice, { ...salt, origin: 'manual', sources: [] }, pepper]),
      { uid: list.uid, baseVersion: 2 },
    );
    expect(again.body.data.items).toEqual(items);
  });

  it('a client that does not send the new fields puts an excluded product back in', async () => {
    const plan = await newPlan();
    const oil = item({ excluded: true });
    const list = await createList(shopper.jwt, plan.uid, [oil]);
    const { excluded: _ignored, ...withoutFields } = oil;

    const response = await putList(shopper.jwt, listData(plan.uid, [withoutFields]), {
      uid: list.uid,
      baseVersion: 1,
    });

    // The list is replaced as sent: a missing field takes its default.
    expect(response.status).toBe(200);
    expect(response.body.data.items[0]).toMatchObject({ excluded: false, version: 2 });
  });

  it('the plan rule applies to products of the recipes, not to the ones added by hand', async () => {
    const plan = await newPlan();
    const outside = await createRecipe(shopper.jwt, { name: 'Receta que no está en el plan' });
    const cursor = await lastSeq(shopper.jwt);

    const response = await putList(
      shopper.jwt,
      listData(plan.uid, [
        manualItemData({ sortOrder: 0 }),
        item({ sortOrder: 1, origin: 'recipes', sources: [source(outside)] }),
        item({ sortOrder: 2, excluded: true, sources: [source(outside)] }),
      ]),
    );

    expectError(response, 422, 'REFERENCE_NOT_FOUND');
    expect(detailPaths(response)).toEqual([
      'items.1.sources.0.recipeUid',
      'items.2.sources.0.recipeUid',
    ]);
    expect(await lastSeq(shopper.jwt)).toBe(cursor);

    // Without the foreign origins the same list is accepted.
    const accepted = await putList(
      shopper.jwt,
      listData(plan.uid, [manualItemData(), item({ sortOrder: 1, excluded: true })]),
    );
    expect(accepted.status).toBe(201);
  });

  it('a product added by hand is marked with PATCH like any other', async () => {
    const plan = await newPlan();
    const pepper = manualItemData();
    const list = await createList(shopper.jwt, plan.uid, [pepper]);

    const response = await patchItem(shopper.jwt, pepper.uid, mark(true, 5));

    expect(response.status).toBe(200);
    expect(response.body.data).toEqual({
      ...list.items[0],
      checked: true,
      checkedAt: at(5),
      // Who made the mark (the owner here; a member of a shared list elsewhere).
      checkedBy: shopper.username,
      version: 2,
      updatedAt: response.body.data.updatedAt,
    });
    expect(response.body.data).toMatchObject({ origin: 'manual', sources: [] });
  });

  it('an excluded product can still be marked; it stays excluded', async () => {
    const plan = await newPlan();
    const oil = item({ excluded: true });
    await createList(shopper.jwt, plan.uid, [oil]);

    const response = await patchItem(shopper.jwt, oil.uid, mark(true, 5));

    expect(response.status).toBe(200);
    expect(response.body.data).toMatchObject({
      excluded: true,
      checked: true,
      checkedAt: at(5),
      version: 2,
    });
  });
});

describe('one live list per plan', () => {
  it('a second uid for the same plan is answered with the list that exists', async () => {
    const plan = await newPlan();
    const list = await createList(shopper.jwt, plan.uid, [item()]);
    const cursor = await lastSeq(shopper.jwt);

    const second = await putList(shopper.jwt, listData(plan.uid, [item(), item({ sortOrder: 1 })]));

    expect(second.status).toBe(200);
    expect(second.body.meta).toEqual({ resolvedTo: 'existing', existingUid: list.uid });
    expect(second.body.data).toEqual(list);
    // Nothing written: no sequence number, and the second uid does not exist.
    expect(await lastSeq(shopper.jwt)).toBe(cursor);
    expect((await feedByUid(shopper.jwt)).has(second.uid)).toBe(false);
  });

  it('two devices creating the list of a plan at once end up with one', async () => {
    const plan = await newPlan();
    const responses = await Promise.all([
      putList(shopper.jwt, listData(plan.uid, [item()])),
      putList(shopper.jwt, listData(plan.uid, [item()])),
    ]);

    expect(responses.map((response) => response.status).sort()).toEqual([200, 201]);
    const created = responses.find((response) => response.status === 201);
    const resolved = responses.find((response) => response.status === 200);
    expect(resolved?.body.meta).toEqual({ resolvedTo: 'existing', existingUid: created?.uid });
    expect(resolved?.body.data).toEqual(created?.body.data);
  });
});

describe('PATCH /shopping-list-items/:uid', () => {
  it('marks a product, without touching the list', async () => {
    const plan = await newPlan();
    const [product, untouched] = [item(), item({ sortOrder: 1 })];
    const list = await createList(shopper.jwt, plan.uid, [product, untouched]);
    const cursor = await lastSeq(shopper.jwt);

    const response = await patchItem(shopper.jwt, product.uid, mark(true, 5));

    expect(response.status).toBe(200);
    const marked = response.body.data;
    expect(() => shoppingListItemSchema.strict().parse(marked)).not.toThrow();
    expect(Object.keys(marked).sort()).toEqual(ITEM_KEYS);
    expect(marked).toEqual({
      ...list.items[0],
      checked: true,
      checkedAt: at(5),
      // Who made the mark (the owner here; a member of a shared list elsewhere).
      checkedBy: shopper.username,
      version: 2,
      updatedAt: marked.updatedAt,
    });

    // One sequence number, one entry in the feed: the product.
    const { changes } = await allChanges(shopper.jwt, 200, cursor);
    expect(await lastSeq(shopper.jwt)).toBe(cursor + 1);
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({
      entity: 'shopping-list-item',
      uid: product.uid,
      version: 2,
    });
    expect(changes[0]?.record).toEqual(marked);

    // The list still has version 1.
    const stale = await putList(shopper.jwt, listData(plan.uid, []), {
      uid: list.uid,
      baseVersion: 2,
    });
    const error = expectError(stale, 409, 'VERSION_CONFLICT');
    expect((error.details as { current: ShoppingList }).current.version).toBe(1);
  });

  it('the latest checkedAt wins; an older or equal mark answers the stored state', async () => {
    const plan = await newPlan();
    const product = item();
    await createList(shopper.jwt, plan.uid, [product]);

    const marked = (await patchItem(shopper.jwt, product.uid, mark(true, 20))).body.data;
    const cursor = await lastSeq(shopper.jwt);

    const older = await patchItem(shopper.jwt, product.uid, mark(false, 10));
    const equal = await patchItem(shopper.jwt, product.uid, mark(false, 20));
    for (const response of [older, equal]) {
      expect(response.status).toBe(200);
      expect(response.body.data).toEqual(marked);
    }
    expect(await lastSeq(shopper.jwt)).toBe(cursor);

    const newer = await patchItem(shopper.jwt, product.uid, mark(false, 21));
    expect(newer.body.data).toMatchObject({ checked: false, checkedAt: at(21), version: 3 });
    expect(await lastSeq(shopper.jwt)).toBe(cursor + 1);
  });

  it('two marks at once: the one made last wins, whatever the order of arrival', async () => {
    const plan = await newPlan();
    const products = Array.from({ length: 6 }, (_, index) => item({ sortOrder: index }));
    await createList(shopper.jwt, plan.uid, products);

    await Promise.all(
      products.flatMap((product, index) => {
        const early = () => patchItem(shopper.jwt, product.uid, mark(true, 40));
        const late = () => patchItem(shopper.jwt, product.uid, mark(false, 41));
        // Half of the pairs are sent in each order.
        return index % 2 === 0 ? [early(), late()] : [late(), early()];
      }),
    );

    const feed = await feedByUid(shopper.jwt);
    for (const product of products) {
      const record = feed.get(product.uid)?.record as unknown as ShoppingListItem;
      expect(record).toMatchObject({ checked: false, checkedAt: at(41) });
      // Applied once (the late one arrived first) or twice.
      expect([2, 3]).toContain(record.version);
    }
  });

  it('repeating the same operation changes nothing', async () => {
    const plan = await newPlan();
    const product = item();
    await createList(shopper.jwt, plan.uid, [product]);
    const opId = uuid();

    const first = await patchItem(shopper.jwt, product.uid, mark(true, 1), opId);
    const cursor = await lastSeq(shopper.jwt);
    const again = await patchItem(shopper.jwt, product.uid, mark(true, 1), opId);

    expect(again.status).toBe(200);
    expect(again.body.data).toEqual(first.body.data);
    expect(await lastSeq(shopper.jwt)).toBe(cursor);
  });

  it('validates the mark and needs the idempotency key', async () => {
    const plan = await newPlan();
    const product = item();
    await createList(shopper.jwt, plan.uid, [product]);
    const cursor = await lastSeq(shopper.jwt);

    const cases: [unknown, string[]][] = [
      [{ checkedAt: at(1) }, ['checked']],
      [{ checked: 'yes', checkedAt: at(1) }, ['checked']],
      [{ checked: true }, ['checkedAt']],
      [{ checked: true, checkedAt: 'hoy' }, ['checkedAt']],
      [{}, ['checked', 'checkedAt']],
    ];
    for (const [data, paths] of cases) {
      const response = await patchItem(shopper.jwt, product.uid, data);
      expectError(response, 422, 'VALIDATION_ERROR');
      expect(detailPaths(response)).toEqual(paths);
    }
    const noData = await call('PATCH', `/shopping-list-items/${product.uid}`, {
      token: shopper.jwt,
      opId: uuid(),
      body: {},
    });
    expectError(noData, 422, 'VALIDATION_ERROR');
    expect(detailPaths(noData)).toEqual(['data']);

    expectError(await patchItem(shopper.jwt, product.uid, mark(true, 1), null), 400, 'BAD_REQUEST');
    expect(await lastSeq(shopper.jwt)).toBe(cursor);
  });

  it('a product that does not exist or was removed is a 404', async () => {
    const plan = await newPlan();
    const product = item();
    const list = await createList(shopper.jwt, plan.uid, [product]);
    await putList(shopper.jwt, listData(plan.uid, []), { uid: list.uid, baseVersion: 1 });

    const missing = await patchItem(shopper.jwt, uuid(), mark(true, 1));
    const removed = await patchItem(shopper.jwt, product.uid, mark(true, 1));
    const malformed = await patchItem(shopper.jwt, 'not-a-uuid', mark(true, 1));

    for (const response of [missing, removed, malformed]) {
      expectError(response, 404, 'NOT_FOUND');
      expect(response.body).toEqual(missing.body);
    }
  });
});

describe('lists in the change feed', () => {
  it('a full download carries the header and every product, as the writes returned them', async () => {
    const reader = await createUser('ListFeed');
    const { recipe, plan } = await createKitchen(reader.jwt);
    const products = Array.from({ length: 5 }, (_, index) =>
      itemData(recipe, { sortOrder: index }),
    );
    const list = await createList(reader.jwt, plan.uid, products);
    const marked = (await patchItem(reader.jwt, nth(products, 2).uid, mark(true, 2))).body.data;

    // Small pages: the rebuild a device does after 410 CURSOR_EXPIRED.
    const { changes, pages } = await allChanges(reader.jwt, 3, 0);
    expect(pages).toBeGreaterThan(1);
    expect(changes.map((change) => change.changeSeq)).toEqual(
      [...changes].map((change) => change.changeSeq).sort((a, b) => a - b),
    );

    const headers = changesOf<ShoppingList>(changes, 'shopping-list');
    expect(headers).toHaveLength(1);
    const { items, ...header } = list;
    expect(headers[0]?.record).toEqual(header);
    expect(() => shoppingListSchema.strict().parse(headers[0]?.record)).not.toThrow();

    const records = changesOf<ShoppingListItem>(changes, 'shopping-list-item');
    expect(records).toHaveLength(5);
    const expected = items.map((product) => (product.uid === marked.uid ? marked : product));
    expect(
      records.map((change) => change.record).sort((a, b) => a!.sortOrder - b!.sortOrder),
    ).toEqual(expected);
    for (const change of records) {
      expect(() => shoppingListItemSchema.strict().parse(change.record)).not.toThrow();
      expect(change.version).toBe(change.record?.version);
    }

    // A cursor ahead of the server still asks for that rebuild.
    const ahead = await call('GET', '/sync/changes', {
      token: reader.jwt,
      query: { cursor: (await lastSeq(reader.jwt)) + 1 },
    });
    expectError(ahead, 410, 'CURSOR_EXPIRED');
  });

  it('a list of 1000 products is written and paged through the feed', async () => {
    const reader = await createUser('ListBig');
    const { recipe, plan } = await createKitchen(reader.jwt);
    const products = Array.from({ length: SHOPPING_LIST_LIMITS.itemsMax }, (_, index) =>
      itemData(recipe, { sortOrder: index, sources: [source(recipe, { recipeName: 'A' })] }),
    );
    const cursor = await lastSeq(reader.jwt);

    const created = await putList(reader.jwt, listData(plan.uid, products));
    expect(created.status).toBe(201);
    expect(created.body.data.items).toHaveLength(1000);
    expect(await lastSeq(reader.jwt)).toBe(cursor + 1001);

    // Half of them change, a quarter goes away.
    const regenerated = await putList(
      reader.jwt,
      listData(
        plan.uid,
        products
          .slice(0, 750)
          .map((product, index) => (index < 500 ? { ...product, unitName: 'Kilogramo' } : product)),
      ),
      { uid: created.uid, baseVersion: 1 },
    );
    expect(regenerated.status).toBe(200);
    expect(regenerated.body.data.items).toHaveLength(750);
    expect(await lastSeq(reader.jwt)).toBe(cursor + 1001 + 1 + 500 + 250);

    const { changes } = await allChanges(reader.jwt, 200, cursor);
    const records = changesOf<ShoppingListItem>(changes, 'shopping-list-item');
    expect(records).toHaveLength(1000);
    expect(records.filter((change) => change.record === null)).toHaveLength(250);
    expect(new Set(changes.map((change) => change.changeSeq)).size).toBe(changes.length);
  });
});

describe('deleting the plan of a list', () => {
  it('deletes the list and its products with it, each one as an entry of the feed', async () => {
    const [plan, kept] = await Promise.all([newPlan(), newPlan()]);
    const products = [item(), item({ sortOrder: 1 }), item({ sortOrder: 2 })];
    const list = await createList(shopper.jwt, plan.uid, products);
    // Already removed by a regeneration: it must not be deleted twice.
    await putList(shopper.jwt, listData(plan.uid, products.slice(0, 2)), {
      uid: list.uid,
      baseVersion: 1,
    });
    const keptProduct = item();
    const keptList = await createList(shopper.jwt, kept.uid, [keptProduct]);
    const cursor = await lastSeq(shopper.jwt);

    expect((await deletePlan(shopper.jwt, plan.uid, plan.version)).status).toBe(204);

    // The plan, the list and the two live products.
    const { changes } = await allChanges(shopper.jwt, 200, cursor);
    expect(await lastSeq(shopper.jwt)).toBe(cursor + 4);
    expect(changes.map((change) => [change.entity, change.uid]).sort()).toEqual(
      [
        ['pantry-plan', plan.uid],
        ['shopping-list', list.uid],
        ['shopping-list-item', nth(products, 0).uid],
        ['shopping-list-item', nth(products, 1).uid],
      ].sort(),
    );
    for (const change of changes) {
      expect(change.record).toBeNull();
      expect(change.deletedAt).toMatch(ISO_RE);
    }
    expect(changes.find((change) => change.uid === list.uid)?.version).toBe(3);
    expect(changes.find((change) => change.uid === nth(products, 0).uid)?.version).toBe(2);

    // Nothing of it can be written any more.
    expectError(
      await patchItem(shopper.jwt, nth(products, 0).uid, mark(true, 1)),
      404,
      'NOT_FOUND',
    );
    const revive = await putList(shopper.jwt, listData(plan.uid, []), {
      uid: list.uid,
      baseVersion: 3,
    });
    const error = expectError(revive, 409, 'VERSION_CONFLICT');
    expect((error.details as { current: ShoppingList }).current.deletedAt).not.toBeNull();
    expectError(await putList(shopper.jwt, listData(plan.uid, [])), 422, 'REFERENCE_NOT_FOUND');

    // Deleting again writes nothing, and the other plan keeps its list.
    expect((await deletePlan(shopper.jwt, plan.uid, plan.version)).status).toBe(204);
    expect(await lastSeq(shopper.jwt)).toBe(cursor + 4);
    const marked = await patchItem(shopper.jwt, keptProduct.uid, mark(true, 1));
    expect(marked.status).toBe(200);
    expect(marked.body.data.listUid).toBe(keptList.uid);
  });

  it('a plan without list is deleted as before', async () => {
    const plan = await newPlan();
    const cursor = await lastSeq(shopper.jwt);

    expect((await deletePlan(shopper.jwt, plan.uid, plan.version)).status).toBe(204);
    expect(await lastSeq(shopper.jwt)).toBe(cursor + 1);
  });
});

describe('permissions of lists and products', () => {
  it('needs a session', async () => {
    const plan = await newPlan();
    const product = item();
    const list = await createList(shopper.jwt, plan.uid, [product]);

    expectError(await putList(null, listData(plan.uid, [])), 401, 'UNAUTHENTICATED');
    expectError(
      await putList(null, listData(plan.uid, []), { uid: list.uid, baseVersion: 1 }),
      401,
      'UNAUTHENTICATED',
    );
    expectError(await patchItem(null, product.uid, mark(true, 1)), 401, 'UNAUTHENTICATED');
  });

  it("another user's list is a 404 for every write, and stays untouched", async () => {
    const plan = await newPlan();
    const product = item({ ingredientName: 'Azafrán secreto' });
    const created = await putList(shopper.jwt, listData(plan.uid, [product]));
    const list = created.body.data;
    const theirs = await createKitchen(other.jwt);
    const cursor = await lastSeq(shopper.jwt);

    const attempts = [
      // "Creating" under that uid would otherwise answer with the list (a read).
      await putList(other.jwt, listData(theirs.plan.uid, []), { uid: list.uid }),
      await putList(other.jwt, listData(theirs.plan.uid, []), { uid: list.uid, baseVersion: 1 }),
      // Naming the owner's plan does not help either.
      await putList(other.jwt, listData(plan.uid, []), { uid: list.uid, baseVersion: 1 }),
      // Replaying the owner's own operation id must not hand the record out.
      await putList(other.jwt, listData(plan.uid, [product]), {
        uid: list.uid,
        opId: created.opId,
      }),
    ];
    for (const response of attempts) {
      expectError(response, 404, 'NOT_FOUND');
      expect(response.text).not.toContain('Azafrán');
    }

    // Still there, same version and products, for its owner.
    expect(await lastSeq(shopper.jwt)).toBe(cursor);
    const again = await putList(shopper.jwt, listData(plan.uid, [product]), {
      uid: list.uid,
      opId: created.opId,
    });
    expect(again.body.data).toEqual(list);
  });

  it("a list cannot be created on another user's plan, nor found through it", async () => {
    const plan = await newPlan();
    const list = await createList(shopper.jwt, plan.uid, [item({ ingredientName: 'Azafrán' })]);
    const cursor = await lastSeq(shopper.jwt);

    // The plan has a live list: the duplicate rule must not answer with it.
    const response = await putList(other.jwt, listData(plan.uid, []));
    const missing = await putList(other.jwt, listData(uuid(), []));

    expectError(response, 422, 'REFERENCE_NOT_FOUND');
    expect(response.body).toEqual(missing.body);
    expect(response.text).not.toContain(list.uid);
    expect(response.text).not.toContain('Azafrán');
    expect(await lastSeq(shopper.jwt)).toBe(cursor);
  });

  it("another user's product cannot be marked: same 404 as one that does not exist", async () => {
    const plan = await newPlan();
    const product = item({ ingredientName: 'Azafrán secreto' });
    const list = await createList(shopper.jwt, plan.uid, [product]);
    const cursor = await lastSeq(shopper.jwt);

    const foreign = await patchItem(other.jwt, product.uid, mark(true, 500));
    const missing = await patchItem(other.jwt, uuid(), mark(true, 500));

    expectError(foreign, 404, 'NOT_FOUND');
    expect(foreign.body).toEqual(missing.body);
    expect(foreign.text).not.toContain('Azafrán');

    // Not marked, no new version, nothing in the owner's sequence.
    expect(await lastSeq(shopper.jwt)).toBe(cursor);
    expect((await feedByUid(shopper.jwt)).get(product.uid)?.record).toEqual(list.items[0]);
  });

  it("a product uid of another user inside one's own list is refused, and their product stays", async () => {
    const plan = await newPlan();
    const product = item({ ingredientName: 'Azafrán secreto' });
    const list = await createList(shopper.jwt, plan.uid, [product]);
    const theirs = await createKitchen(other.jwt);
    const theirList = await createList(other.jwt, theirs.plan.uid, [itemData(theirs.recipe)]);
    const another = await newPlan(other.jwt, theirs.recipe.uid);
    const ownOther = itemData(theirs.recipe);
    await createList(other.jwt, another.uid, [ownOther]);
    const cursor = await lastSeq(shopper.jwt);
    const theirCursor = await lastSeq(other.jwt);

    const hijack = (uid: string) => itemData(theirs.recipe, { uid, ingredientName: 'Robado' });

    const regenerated = await putList(
      other.jwt,
      listData(theirs.plan.uid, [itemData(theirs.recipe), hijack(product.uid)]),
      { uid: theirList.uid, baseVersion: 1 },
    );
    // A product of another list of the same user gets the very same answer.
    const ownCollision = await putList(
      other.jwt,
      listData(theirs.plan.uid, [itemData(theirs.recipe), hijack(ownOther.uid)]),
      { uid: theirList.uid, baseVersion: 1 },
    );

    expectError(regenerated, 422, 'VALIDATION_ERROR');
    expect(detailPaths(regenerated)).toEqual(['items.1.uid']);
    expect(regenerated.body).toEqual(ownCollision.body);
    expect(regenerated.text).not.toContain('Azafrán');

    // Nobody's data moved.
    expect(await lastSeq(other.jwt)).toBe(theirCursor);
    expect(await lastSeq(shopper.jwt)).toBe(cursor);
    expect((await feedByUid(shopper.jwt)).get(product.uid)?.record).toEqual(list.items[0]);
  });

  it('a product uid of another user is refused when creating a list too', async () => {
    const plan = await newPlan();
    const product = item({ ingredientName: 'Azafrán secreto' });
    const list = await createList(shopper.jwt, plan.uid, [product]);
    const theirs = await createKitchen(other.jwt);
    const cursor = await lastSeq(shopper.jwt);
    const theirCursor = await lastSeq(other.jwt);

    const response = await putList(
      other.jwt,
      listData(theirs.plan.uid, [itemData(theirs.recipe, { uid: product.uid })]),
    );

    expectError(response, 422, 'VALIDATION_ERROR');
    expect(detailPaths(response)).toEqual(['items.0.uid']);
    expect(response.text).not.toContain('Azafrán');
    // The list was not created either.
    expect(await lastSeq(other.jwt)).toBe(theirCursor);
    expect(await lastSeq(shopper.jwt)).toBe(cursor);
    expect((await feedByUid(shopper.jwt)).get(product.uid)?.record).toEqual(list.items[0]);
  });

  it('lists and products travel in the feed of their owner only', async () => {
    const plan = await newPlan();
    const product = item();
    const list = await createList(shopper.jwt, plan.uid, [product]);
    await patchItem(shopper.jwt, product.uid, mark(true, 1));

    const mine = await feedByUid(shopper.jwt);
    expect(mine.get(list.uid)?.entity).toBe('shopping-list');
    expect(mine.get(product.uid)?.entity).toBe('shopping-list-item');

    const theirs = await feedByUid(other.jwt);
    expect(theirs.has(list.uid)).toBe(false);
    expect(theirs.has(product.uid)).toBe(false);
  });

  it('the owner comes from the session: an owner sent in the body is ignored', async () => {
    const plan = await newPlan();
    const product = { ...item(), owner: other.id, ownerId: other.id, version: 40, listUid: uuid() };
    const response = await putList(shopper.jwt, {
      ...listData(plan.uid, [product]),
      owner: other.id,
      version: 40,
    });

    expect(response.status).toBe(201);
    expect(response.body.data.version).toBe(1);
    expect(response.body.data.items[0]).toMatchObject({ version: 1, listUid: response.uid });
    const theirs = await feedByUid(other.jwt);
    expect(theirs.has(response.uid)).toBe(false);
    expect(theirs.has(product.uid)).toBe(false);
  });

  it('a product added by hand by another user is out of reach like any other', async () => {
    const theirs = await createKitchen(other.jwt);
    const secret = manualItemData({ ingredientName: 'Trufa escondida' });
    const theirList = await createList(other.jwt, theirs.plan.uid, [secret]);
    const plan = await newPlan();
    const cursor = await lastSeq(shopper.jwt);
    const theirCursor = await lastSeq(other.jwt);

    const marked = await patchItem(shopper.jwt, secret.uid, mark(true, 500));
    const missing = await patchItem(shopper.jwt, uuid(), mark(true, 500));
    const hijacked = await putList(
      shopper.jwt,
      listData(plan.uid, [manualItemData({ uid: secret.uid, ingredientName: 'Robado' })]),
    );

    expectError(marked, 404, 'NOT_FOUND');
    expect(marked.body).toEqual(missing.body);
    expectError(hijacked, 422, 'VALIDATION_ERROR');
    expect(detailPaths(hijacked)).toEqual(['items.0.uid']);
    for (const response of [marked, hijacked]) expect(response.text).not.toContain('Trufa');

    // Nothing moved on either side, and it never reaches the other feed.
    expect(await lastSeq(shopper.jwt)).toBe(cursor);
    expect(await lastSeq(other.jwt)).toBe(theirCursor);
    expect((await feedByUid(shopper.jwt)).has(secret.uid)).toBe(false);
    expect((await feedByUid(other.jwt)).get(secret.uid)?.record).toEqual(theirList.items[0]);
  });

  it('lists and products have no read and no delete of their own', async () => {
    const plan = await newPlan();
    const product = item();
    const list = await createList(shopper.jwt, plan.uid, [product]);

    const attempts = [
      await call('GET', '/shopping-lists', { token: shopper.jwt }),
      await call('GET', `/shopping-lists/${list.uid}`, { token: shopper.jwt }),
      await call('GET', `/shopping-list-items/${product.uid}`, { token: shopper.jwt }),
      await call('DELETE', `/shopping-lists/${list.uid}`, {
        token: shopper.jwt,
        opId: uuid(),
        query: { baseVersion: 1 },
      }),
      await call('DELETE', `/shopping-list-items/${product.uid}`, {
        token: shopper.jwt,
        opId: uuid(),
        query: { baseVersion: 1 },
      }),
    ];
    for (const response of attempts) expect([404, 405]).toContain(response.status);
    expect((await feedByUid(shopper.jwt)).get(list.uid)?.record).not.toBeNull();
  });
});
