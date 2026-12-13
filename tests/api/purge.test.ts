import type { Plan, Recipe, SavedRecipe, ShoppingListWithItems } from '@despensa/types';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  allChanges,
  createStore,
  createUser,
  deleteStore,
  expectError,
  getChanges,
  lastSeq,
  putStore,
  type Change,
  type StoreRecord,
  type TestUser,
} from '../support/api';
import { deletePlan, createPlan, meal } from '../support/plans';
import { checkSaved, deleteSaved, saveRecipe } from '../support/public-recipes';
import {
  ageDeleted,
  rowId,
  rowsLeft,
  runPurge,
  scalar,
  type PurgeResult,
  type SyncedTable,
} from '../support/purge';
import {
  createIngredient,
  createRecipe,
  createUnit,
  deleteResource,
  fixture,
  globalIngredient,
  globalUnit,
  line,
  putRecipe,
  recipeData,
  uploadImage,
} from '../support/recipes';
import { PLAN_DAY, createList, feedByUid, itemData, listData, putList } from '../support/shopping';

// The purge is a scheduled task (docs/DATABASE.md §6). These tests delete
// records through the API, move their deletion 91 days into the past in the
// database and run the purge in a process of its own, as an operator would.
// Each run boots the backend once, so the scenarios are built first and
// every `it` looks at one consequence of the same run.

const BOOT = 240_000;

const expectDeleted = async (response: Promise<{ status: number; text: string }>) => {
  const { status, text } = await response;
  expect(status, text).toBe(204);
};

const ZERO = {
  'shopping-list-item': 0,
  'shopping-list': 0,
  'pantry-plan': 0,
  'saved-recipe': 0,
  recipe: 0,
  ingredient: 0,
  unit: 0,
  store: 0,
};

/** The feed without the given records, comparable with toEqual. */
const without = (feed: Map<string, Change>, uids: readonly string[]): Record<string, Change> =>
  Object.fromEntries([...feed].filter(([uid]) => !uids.includes(uid)));

describe('purge of deleted records', () => {
  // `main` owns the records that are purged, `bystander` owns records that
  // must not notice, and publishes the recipes `main` saves.
  let main: TestUser;
  let bystander: TestUser;

  let liveStore: StoreRecord;
  let oldStore: StoreRecord;
  let recentStore: StoreRecord;
  let liveRecipe: Recipe;
  let oldRecipe: Recipe;
  let imageUrl: string;
  let keptPublic: Recipe;
  let savedKept: SavedRecipe;
  let livePlan: Plan;
  let liveList: ShoppingListWithItems;

  /** uid of every record of `main` that the first run must purge, by table. */
  const aged = new Map<SyncedTable, string[]>();
  const agedUids = (): string[] => [...aged.values()].flat();

  let oldRecipeId: number;
  let oldRecipeLineIds: number[];
  let oldPlanId: number;
  let oldPlanMealIds: number[];
  let globalRows: number;

  let staleCursor: number;
  let horizon: number;
  let lastSeqBefore: number;
  let feedBefore: Map<string, Change>;
  let bystanderStale: number;
  let bystanderFeedBefore: Map<string, Change>;

  let first: PurgeResult;

  beforeAll(async () => {
    // `main` first: a lower id is purged earlier in a run (see the last describe).
    main = await createUser('Purga');
    bystander = await createUser('Ajeno');

    // --- main: records that stay ---------------------------------------
    liveStore = await createStore(main.jwt, 'Mercado vivo');
    const liveIngredient = await createIngredient(main.jwt, 'Chile de la casa');
    liveRecipe = await createRecipe(main.jwt, {
      ingredients: [
        line(liveIngredient.uid, '2', 2, 1, globalUnit('Pieza').uid, liveStore.uid),
        line(globalIngredient('Sal').uid, '1', 1, 1, globalUnit('Cucharadita').uid),
      ],
    });

    // --- main: records that will be deleted and aged --------------------
    oldStore = await createStore(main.jwt, 'Mercado viejo');
    const usedIngredient = await createIngredient(main.jwt, 'Hierba vieja');
    const usedUnit = await createUnit(main.jwt, 'Puño viejo', 'Puños viejos');
    const loneIngredient = await createIngredient(main.jwt, 'Raíz suelta');
    const loneUnit = await createUnit(main.jwt, 'Pizca suelta', 'Pizcas sueltas');
    oldRecipe = await createRecipe(main.jwt, {
      ingredients: [line(usedIngredient.uid, '1', 1, 1, usedUnit.uid, oldStore.uid)],
    });
    const withImage = await uploadImage(main.jwt, oldRecipe.uid, { content: fixture('photo.jpg') });
    expect(withImage.status, withImage.text).toBe(200);
    imageUrl = withImage.body.data.image!.url;

    const oldPublic = await createRecipe(bystander.jwt, { visibility: 'public' });
    keptPublic = await createRecipe(bystander.jwt, { visibility: 'public' });
    const savedOld = await saveRecipe(main.jwt, oldPublic.uid);
    savedKept = await saveRecipe(main.jwt, keptPublic.uid);

    const oldPlan = await createPlan(main.jwt, {
      meals: [meal(PLAN_DAY, 'comida', liveRecipe.uid)],
    });
    const oldList = await createList(main.jwt, oldPlan.uid, [
      itemData(liveRecipe, { sortOrder: 0 }),
      itemData(liveRecipe, { sortOrder: 1, ingredientName: 'Frijol' }),
      itemData(liveRecipe, { sortOrder: 2, ingredientName: 'Maíz' }),
    ]);

    livePlan = await createPlan(main.jwt, { meals: [meal(PLAN_DAY, 'comida', liveRecipe.uid)] });
    const keptItems = [
      itemData(liveRecipe, { sortOrder: 0 }),
      itemData(liveRecipe, { sortOrder: 1, ingredientName: 'Frijol' }),
    ];
    const droppedItem = itemData(liveRecipe, { sortOrder: 2, ingredientName: 'Maíz' });
    liveList = await createList(main.jwt, livePlan.uid, [...keptItems, droppedItem]);

    // A device that synchronized here and then stayed away.
    staleCursor = (await allChanges(main.jwt)).cursor;

    // --- main: the deletions --------------------------------------------
    await expectDeleted(deleteStore(main.jwt, oldStore.uid, 1));
    await expectDeleted(deleteResource('recipes', main.jwt, oldRecipe.uid, 2));
    // Only now can they go: nothing alive uses them any more.
    await expectDeleted(deleteResource('ingredients', main.jwt, usedIngredient.uid, 1));
    await expectDeleted(deleteResource('units', main.jwt, usedUnit.uid, 1));
    await expectDeleted(deleteResource('ingredients', main.jwt, loneIngredient.uid, 1));
    await expectDeleted(deleteResource('units', main.jwt, loneUnit.uid, 1));
    await expectDeleted(deleteSaved(main.jwt, savedOld.uid, 1));
    await expectDeleted(deletePlan(main.jwt, oldPlan.uid, 1));
    // Regenerating a live list deletes the product that is no longer in it.
    const regenerated = await putList(main.jwt, listData(livePlan.uid, keptItems), {
      uid: liveList.uid,
      baseVersion: 1,
    });
    expect(regenerated.status, regenerated.text).toBe(200);
    liveList = regenerated.body.data;

    // Deleted after everything else and left recent: it stays in the feed.
    recentStore = await createStore(main.jwt, 'Mercado reciente');
    await expectDeleted(deleteStore(main.jwt, recentStore.uid, 1));

    // The owner of a recipe that `main` still has saved deletes it long ago.
    await expectDeleted(deleteResource('recipes', bystander.jwt, keptPublic.uid, 1));

    // --- bystander: its own data, with a recent deletion ------------------
    const bystanderStore = await createStore(bystander.jwt, 'Tienda ajena');
    bystanderStale = (await allChanges(bystander.jwt)).cursor;
    await expectDeleted(deleteStore(bystander.jwt, bystanderStore.uid, 1));
    await createStore(bystander.jwt, 'Otra tienda ajena');

    // --- what the database holds before the purge -------------------------
    aged.set('stores', [oldStore.uid]);
    aged.set('recipes', [oldRecipe.uid]);
    aged.set('ingredients', [usedIngredient.uid, loneIngredient.uid]);
    aged.set('measurement_units', [usedUnit.uid, loneUnit.uid]);
    aged.set('saved_recipes', [savedOld.uid]);
    aged.set('pantry_plans', [oldPlan.uid]);
    aged.set('shopping_lists', [oldList.uid]);
    aged.set('shopping_list_items', [...oldList.items.map((item) => item.uid), droppedItem.uid]);

    feedBefore = await feedByUid(main.jwt);
    lastSeqBefore = await lastSeq(main.jwt);
    horizon = Math.max(...agedUids().map((uid) => feedBefore.get(uid)!.changeSeq));

    oldRecipeId = rowId('recipes', oldRecipe.uid);
    oldRecipeLineIds = [
      scalar(
        `SELECT cmp_id FROM recipes_cmps WHERE entity_id = ${oldRecipeId} AND field = 'ingredients'`,
      ),
    ];
    oldPlanId = rowId('pantry_plans', oldPlan.uid);
    oldPlanMealIds = [
      scalar(`SELECT cmp_id FROM pantry_plans_cmps WHERE entity_id = ${oldPlanId}`),
    ];
    globalRows =
      scalar(`SELECT count(*) FROM ingredients WHERE scope = 'global'`) +
      scalar(`SELECT count(*) FROM measurement_units WHERE scope = 'global'`);
    expect((await fetch(imageUrl)).status).toBe(200);

    for (const [table, uids] of aged) ageDeleted(table, uids);
    // The bystander's recipe is old too, but `main` still has it saved.
    ageDeleted('recipes', [keptPublic.uid]);
    bystanderFeedBefore = await feedByUid(bystander.jwt);

    first = await runPurge();
  }, BOOT);

  describe('what a run removes', () => {
    it('reports exactly the records deleted longer ago than the retention period', () => {
      expect(first.skipped).toBe(false);
      expect(first.failedUsers).toBe(0);
      expect(first.users).toBe(1);
      expect(first.files).toBe(1);
      expect(first.purged).toEqual({
        'shopping-list-item': 4,
        'shopping-list': 1,
        'pantry-plan': 1,
        'saved-recipe': 1,
        recipe: 1,
        ingredient: 2,
        unit: 2,
        store: 1,
      });
      // 90 days by default.
      const days = (Date.now() - Date.parse(first.cutoff)) / 86_400_000;
      expect(days).toBeGreaterThan(89.9);
      expect(days).toBeLessThan(90.1);
    });

    it.each([
      ['store', 'stores'],
      ['custom ingredient', 'ingredients'],
      ['custom unit', 'measurement_units'],
      ['recipe', 'recipes'],
      ['saved recipe', 'saved_recipes'],
      ['plan', 'pantry_plans'],
      ['shopping list', 'shopping_lists'],
      ['shopping list product', 'shopping_list_items'],
    ] as const)('%s: the old deleted rows are physically gone', (_name, table) => {
      expect(rowsLeft(table, aged.get(table)!)).toBe(0);
    });

    it('takes the ingredients, steps and meal types of a recipe with it', () => {
      expect(scalar(`SELECT count(*) FROM recipes_cmps WHERE entity_id = ${oldRecipeId}`)).toBe(0);
      expect(
        scalar(
          `SELECT count(*) FROM components_recipe_ingredients WHERE id IN (${oldRecipeLineIds.join(', ')})`,
        ),
      ).toBe(0);
      expect(
        scalar(`SELECT count(*) FROM recipes_meal_types_lnk WHERE recipe_id = ${oldRecipeId}`),
      ).toBe(0);
    });

    it('removes the image of a purged recipe from the storage', async () => {
      expect((await fetch(imageUrl)).status).toBe(404);
      expect(
        scalar(
          `SELECT count(*) FROM files_related_mph WHERE related_type = 'api::recipe.recipe' AND related_id = ${oldRecipeId}`,
        ),
      ).toBe(0);
    });

    it('takes the meals of a plan with it', () => {
      expect(scalar(`SELECT count(*) FROM pantry_plans_cmps WHERE entity_id = ${oldPlanId}`)).toBe(
        0,
      );
      expect(
        scalar(
          `SELECT count(*) FROM components_plan_meals WHERE id IN (${oldPlanMealIds.join(', ')})`,
        ),
      ).toBe(0);
    });
  });

  describe('what a run leaves alone', () => {
    it('a record deleted recently keeps its row and its place in the feed', async () => {
      expect(rowsLeft('stores', [recentStore.uid])).toBe(1);
      const feed = await feedByUid(main.jwt);
      expect(feed.get(recentStore.uid)).toMatchObject({ entity: 'store', record: null });
      expect(feed.get(recentStore.uid)!.deletedAt).not.toBeNull();
    });

    it('live records are untouched: same rows, same feed entries', async () => {
      expect(rowsLeft('stores', [liveStore.uid])).toBe(1);
      expect(rowsLeft('recipes', [liveRecipe.uid])).toBe(1);
      expect(rowsLeft('pantry_plans', [livePlan.uid])).toBe(1);
      expect(rowsLeft('shopping_lists', [liveList.uid])).toBe(1);
      expect(
        rowsLeft(
          'shopping_list_items',
          liveList.items.map((item) => item.uid),
        ),
      ).toBe(2);

      // Everything that was not purged reads exactly as before: version,
      // changeSeq and content (the live recipe still has its lines, the live
      // plan its meals, the live list its products).
      const feed = await feedByUid(main.jwt);
      expect(Object.fromEntries(feed)).toEqual(without(feedBefore, agedUids()));
      expect((feed.get(liveRecipe.uid)!.record as unknown as Recipe).ingredients).toHaveLength(2);
    });

    it('the global catalog is untouched', () => {
      expect(
        scalar(`SELECT count(*) FROM ingredients WHERE scope = 'global'`) +
          scalar(`SELECT count(*) FROM measurement_units WHERE scope = 'global'`),
      ).toBe(globalRows);
    });

    it('a deleted recipe somebody still has saved waits, and the saved link still names it', async () => {
      expect(rowsLeft('recipes', [keptPublic.uid])).toBe(1);
      const feed = await feedByUid(main.jwt);
      expect(feed.get(savedKept.uid)!.record).toMatchObject({ recipeUid: keptPublic.uid });
      const check = await checkSaved(main.jwt, [{ recipeUid: keptPublic.uid, version: 1 }]);
      expect(check.status).toBe(200);
      expect(check.body.data.unavailable).toEqual([keptPublic.uid]);
    });

    it('does not consume sequence numbers', async () => {
      expect(await lastSeq(main.jwt)).toBe(lastSeqBefore);
    });
  });

  describe('cursors after a purge', () => {
    it('a cursor older than what was purged → 410 CURSOR_EXPIRED', async () => {
      expect(staleCursor).toBeGreaterThan(0);
      expect(staleCursor).toBeLessThan(horizon);
      expectError(await getChanges(main.jwt, { cursor: staleCursor }), 410, 'CURSOR_EXPIRED');
      // Right up to the last purged deletion.
      expectError(await getChanges(main.jwt, { cursor: horizon - 1 }), 410, 'CURSOR_EXPIRED');
      expectError(await getChanges(main.jwt, { cursor: 1, limit: 1 }), 410, 'CURSOR_EXPIRED');
    });

    it('a cursor that already saw every purged deletion keeps working', async () => {
      // Exactly at the horizon: nothing purged is ahead of it.
      const atHorizon = await getChanges(main.jwt, { cursor: horizon });
      expect(atHorizon.status).toBe(200);
      expect(atHorizon.body.data.changes.map((change) => change.uid)).toEqual(
        [...feedBefore.values()]
          .filter((change) => change.changeSeq > horizon)
          .sort((a, b) => a.changeSeq - b.changeSeq)
          .map((change) => change.uid),
      );
      expect(atHorizon.body.data.changes.map((change) => change.uid)).toContain(recentStore.uid);

      const upToDate = await getChanges(main.jwt, { cursor: lastSeqBefore });
      expect(upToDate.body).toEqual({
        data: { changes: [], nextCursor: lastSeqBefore, hasMore: false },
      });
    });

    it('the complete download from cursor 0 works and carries nothing purged', async () => {
      const { changes, cursor } = await allChanges(main.jwt);
      expect(cursor).toBe(lastSeqBefore);
      const uids = changes.map((change) => change.uid);
      for (const uid of agedUids()) expect(uids).not.toContain(uid);
      expect(uids.sort()).toEqual(Object.keys(without(feedBefore, agedUids())).sort());
      expect(changes.map((change) => change.changeSeq)).toEqual(
        changes.map((change) => change.changeSeq).sort((a, b) => a - b),
      );
    });

    it('the complete download in small pages never gets a 410 on the way', async () => {
      // Its first page reaches the purge horizon whatever the limit: a
      // second request below the horizon would be taken for a stale device.
      const firstPage = (await getChanges(main.jwt, { cursor: 0, limit: 2 })).body.data;
      expect(firstPage.changes.length).toBeGreaterThan(2);
      expect(firstPage.nextCursor).toBe(horizon);
      expect(firstPage.hasMore).toBe(true);
      expect(firstPage.changes.every((change) => change.changeSeq <= horizon)).toBe(true);

      const paged = await allChanges(main.jwt, 2);
      expect(paged.pages).toBeGreaterThan(1);
      expect(paged.cursor).toBe(lastSeqBefore);
      expect(paged.changes.map((change) => change.uid)).toEqual(
        (await allChanges(main.jwt)).changes.map((change) => change.uid),
      );
    });

    it('the device that got 410 downloads from 0 and is up to date again', async () => {
      expectError(await getChanges(main.jwt, { cursor: staleCursor }), 410, 'CURSOR_EXPIRED');
      const { cursor } = await allChanges(main.jwt, 5);
      const next = await getChanges(main.jwt, { cursor });
      expect(next.body.data).toEqual({ changes: [], nextCursor: cursor, hasMore: false });
    });
  });

  describe('isolation between users', () => {
    it('the purge of one user changes nothing in the feed of another', async () => {
      const feed = await feedByUid(bystander.jwt);
      expect(Object.fromEntries(feed)).toEqual(Object.fromEntries(bystanderFeedBefore));
    });

    it('nor its purge horizon: an old cursor of the other user still works', async () => {
      expect(bystanderStale).toBeGreaterThan(0);
      const response = await getChanges(bystander.jwt, { cursor: bystanderStale });
      expect(response.status).toBe(200);
      expect(response.body.data.changes).toHaveLength(2);
      expect((await getChanges(bystander.jwt, { cursor: 1 })).status).toBe(200);
    });

    it('a cursor ahead of lastSeq is still 410 for everybody', async () => {
      const ahead = (await lastSeq(bystander.jwt)) + 1;
      expectError(await getChanges(bystander.jwt, { cursor: ahead }), 410, 'CURSOR_EXPIRED');
    });
  });

  describe('writes after a purge', () => {
    it('the sequence goes on, and a purged uid is free again', async () => {
      const again = await putStore(main.jwt, { name: 'Mercado nuevo' }, { uid: oldStore.uid });
      expect(again.status, again.text).toBe(201);
      expect(again.body.data.version).toBe(1);
      expect(await lastSeq(main.jwt)).toBe(lastSeqBefore + 1);

      const page = (await getChanges(main.jwt, { cursor: lastSeqBefore })).body.data;
      expect(page.changes.map((change) => change.uid)).toEqual([oldStore.uid]);
      expect(page.changes[0]?.record).toMatchObject({ name: 'Mercado nuevo' });
    });

    it('a write to a purged record answers like one that never existed', async () => {
      const response = await putRecipe(main.jwt, recipeData(), {
        uid: oldRecipe.uid,
        baseVersion: 3,
      });
      expectError(response, 404, 'NOT_FOUND');
      expect(rowsLeft('recipes', [oldRecipe.uid])).toBe(0);
    });
  });

  describe('batches, two runs at once and running again', () => {
    let hoarder: TestUser;
    let hoarderStores: StoreRecord[];
    let hoarderStale: number;
    let runs: PurgeResult[];
    let feedAfterRuns: Map<string, Change>;
    let again: PurgeResult;

    beforeAll(async () => {
      hoarder = await createUser('Lotes');
      hoarderStores = [];
      for (let index = 0; index < 12; index += 1) {
        hoarderStores.push(await createStore(hoarder.jwt, `Tienda ${index}`));
      }
      hoarderStale = (await allChanges(hoarder.jwt)).cursor;
      for (const store of hoarderStores)
        await expectDeleted(deleteStore(hoarder.jwt, store.uid, 1));
      ageDeleted(
        'stores',
        hoarderStores.map((store) => store.uid),
      );

      // `main` lets go of the recipe its owner deleted long ago.
      await expectDeleted(deleteSaved(main.jwt, savedKept.uid, 1));
      ageDeleted('saved_recipes', [savedKept.uid]);

      // Two processes at the same time, with batches of 5 records.
      runs = await Promise.all([
        runPurge({ PURGE_BATCH_SIZE: '5' }),
        runPurge({ PURGE_BATCH_SIZE: '5' }),
      ]);
      feedAfterRuns = await feedByUid(main.jwt);
      again = await runPurge();
    }, BOOT * 2);

    const total = (entity: string) => runs.reduce((sum, run) => sum + (run.purged[entity] ?? 0), 0);

    it('two runs at once purge every record exactly once', () => {
      expect(runs.some((run) => !run.skipped)).toBe(true);
      expect(runs.every((run) => run.failedUsers === 0)).toBe(true);
      expect(total('store')).toBe(12);
      expect(total('saved-recipe')).toBe(1);
      expect(
        rowsLeft(
          'stores',
          hoarderStores.map((store) => store.uid),
        ),
      ).toBe(0);
    });

    it('a user with more deleted records than a batch is purged whole', async () => {
      expectError(await getChanges(hoarder.jwt, { cursor: hoarderStale }), 410, 'CURSOR_EXPIRED');
      expect((await allChanges(hoarder.jwt, 3)).changes).toEqual([]);
      expect(await lastSeq(hoarder.jwt)).toBe(24);
      expect((await getChanges(hoarder.jwt, { cursor: 24 })).status).toBe(200);
    });

    it('a recipe goes once the last saved link to it is purged', () => {
      expect(rowsLeft('saved_recipes', [savedKept.uid])).toBe(0);
      expect(total('recipe')).toBe(1);
      expect(rowsLeft('recipes', [keptPublic.uid])).toBe(0);
    });

    it('running again purges nothing and changes nothing', async () => {
      expect(again.skipped).toBe(false);
      expect(again.users).toBe(0);
      expect(again.files).toBe(0);
      expect(again.purged).toEqual(ZERO);
      expect(Object.fromEntries(await feedByUid(main.jwt))).toEqual(
        Object.fromEntries(feedAfterRuns),
      );
      expect(rowsLeft('stores', [recentStore.uid])).toBe(1);
    });
  });
});
