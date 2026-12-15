import { MemoryLocalStore } from '@despensa/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isNetworkError } from '@/data/api/errors';
import { createTestWorkspace, type TestWorkspace } from '@/test/harness';
import { addRecipeWith, listItems, lunchAndDinner } from '@/test/shopping';
import { ListNotSyncedError, ListSharing, sharedListUrl } from './list-sharing';

describe('ListSharing', () => {
  let ws: TestWorkspace;

  beforeEach(async () => {
    ws = createTestWorkspace({ store: new MemoryLocalStore() });
    await ws.catalog.seed();
  });

  afterEach(async () => {
    await ws.store.destroy();
  });

  const syncedPlan = async () => {
    const atole = await addRecipeWith(ws, 'Atole', [['Leche', '1', 'Taza']]);
    const plan = await ws.plans.accept(lunchAndDinner(atole.uid, null));
    await ws.engine.runCycle();
    const shopping = await ws.shoppingLists.forPlan(plan.uid);
    if (!shopping) throw new Error('No list');
    return { plan, list: shopping.list };
  };

  it('builds the link of the shared page from the origin and the token', () => {
    expect(sharedListUrl('https://despensa.app/', 'abc_-1')).toBe(
      'https://despensa.app/compartida/?t=abc_-1',
    );
  });

  it('creates the link, writes it on the device at once and asks for a sync', async () => {
    const { plan, list } = await syncedPlan();
    const requestSync = vi.fn();
    const sharing = new ListSharing({
      api: ws.sharedLists,
      shoppingLists: ws.shoppingLists,
      requestSync,
    });

    const share = await sharing.share(list);

    expect(share).toMatchObject({ members: [] });
    expect((await ws.shoppingLists.forPlan(plan.uid))?.list.share).toEqual(share);
    expect(requestSync).toHaveBeenCalledTimes(1);
    expect(await ws.outbox()).toEqual([]);
    // Sharing again answers the same link.
    expect(await sharing.share(list)).toEqual(share);

    // The feed brings the header with the link; regenerating keeps it.
    await ws.engine.runCycle();
    await ws.shoppingLists.regenerate(plan.uid);
    expect((await ws.shoppingLists.forPlan(plan.uid))?.list.share).toEqual(share);
    await ws.engine.runCycle();
    expect((await ws.shoppingLists.forPlan(plan.uid))?.list.share?.token).toBe(share.token);
  });

  it('stopping clears it on the device and on the server', async () => {
    const { plan, list } = await syncedPlan();
    await ws.listSharing.share(list);

    await ws.listSharing.unshare(list);

    expect((await ws.shoppingLists.forPlan(plan.uid))?.list.share).toBeNull();
    expect(ws.server.records.get(list.uid)?.data.share).toBeNull();
    expect(ws.server.callsTo('DELETE', `/shopping-lists/${list.uid}/share`)).toHaveLength(1);
  });

  it('a list that never reached the server cannot be shared yet', async () => {
    const atole = await addRecipeWith(ws, 'Atole', [['Leche', '1', 'Taza']]);
    const plan = await ws.plans.accept(lunchAndDinner(atole.uid, null));
    const list = (await ws.shoppingLists.forPlan(plan.uid))?.list;
    if (!list) throw new Error('No list');

    await expect(ws.listSharing.share(list)).rejects.toBeInstanceOf(ListNotSyncedError);
    expect(ws.server.callsTo('PUT', '/shopping-lists/')).toEqual([]);
  });

  it('without a connection nothing changes on the device', async () => {
    const { plan, list } = await syncedPlan();
    ws.server.intercept(() => {
      throw new TypeError('offline');
    });

    const failure = await ws.listSharing.share(list).catch((error: unknown) => error);

    expect(isNetworkError(failure)).toBe(true);
    expect((await ws.shoppingLists.forPlan(plan.uid))?.list.share ?? null).toBeNull();
  });

  it('marks made on this device say who made them; marks of members arrive by the feed', async () => {
    const { plan } = await syncedPlan();
    const [milk] = await listItems(ws, plan.uid);
    if (!milk) throw new Error('No product');

    await ws.shoppingLists.setChecked(milk.uid, true);
    expect((await listItems(ws, plan.uid))[0]).toMatchObject({
      checked: true,
      checkedBy: 'tester',
    });
    await ws.engine.runCycle();

    ws.server.remoteCheck(milk.uid, false, '2026-12-14T12:00:00.000Z', 'ana');
    ws.server.remoteCheck(milk.uid, true, '2026-12-14T12:01:00.000Z', 'ana');
    await ws.engine.runCycle();
    expect((await listItems(ws, plan.uid))[0]).toMatchObject({ checked: true, checkedBy: 'ana' });
  });
});
