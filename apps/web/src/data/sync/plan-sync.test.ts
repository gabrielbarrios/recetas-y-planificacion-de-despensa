// @vitest-environment node
import type { PlanInput } from '@despensa/types';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestWorkspace, draft, type TestWorkspace } from '@/test/harness';
import type { LocalPlan } from '../local/records';
import { observeSyncProblems, type SyncProblem } from './sync-problems';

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

describe('pantry plans against the fake server', () => {
  let ws: TestWorkspace;

  const stored = (uid: string) => ws.store.get<LocalPlan>('plans', uid);
  const problems = () =>
    new Promise<SyncProblem[]>((resolve) => {
      const stop = observeSyncProblems(ws.store, (list) => {
        resolve(list);
        queueMicrotask(() => stop());
      });
    });

  beforeEach(async () => {
    ws = createTestWorkspace();
    await ws.catalog.seed();
  });

  afterEach(async () => {
    await ws.store.destroy();
  });

  it('a plan accepted offline is sent with PUT /pantry-plans/:uid when the connection is back', async () => {
    const sopa = await ws.recipes.save(draft({ name: 'Sopa de fideo' }));
    await ws.engine.runCycle();

    // Offline: every request fails before reaching the server.
    ws.server.intercept(() => {
      throw new TypeError('Failed to fetch');
    });
    const plan = await ws.plans.accept(dinnerPlan(sopa.uid));
    const offline = await ws.engine.runCycle();
    expect(offline.outcome).not.toBe('completed');
    expect(await stored(plan.uid)).toMatchObject({ version: 0, syncState: 'pending' });
    // The plan and, after it, its shopping list.
    expect((await ws.outbox()).map((op) => op.entity)).toEqual(['pantry-plan', 'shopping-list']);

    ws.server.intercept(null);
    const result = await ws.engine.runCycle();

    expect(result).toMatchObject({ outcome: 'completed', failed: 0, conflicts: 0 });
    const put = ws.server.callsTo('PUT', '/pantry-plans/').at(-1);
    expect(put?.path).toBe(`/pantry-plans/${plan.uid}`);
    expect(put?.headers.get('Idempotency-Key')).toBeTruthy();
    expect(put?.body).toEqual({
      baseVersion: 0,
      data: {
        name: 'Cena del lunes',
        planType: 'day',
        startDate: '2026-12-07',
        endDate: '2026-12-07',
        mealTypes: ['cena'],
        filters: NO_FILTERS,
        meals: [{ date: '2026-12-07', mealType: 'cena', recipeUid: sopa.uid }],
      },
    });
    expect(await ws.outbox()).toEqual([]);
    // The answer of the server, with the name it copied, is what stays.
    expect(await stored(plan.uid)).toMatchObject({
      version: 1,
      syncState: 'synced',
      meals: [{ recipeUid: sopa.uid, recipeName: 'Sopa de fideo' }],
    });
  });

  it('a change of slot travels as a new version on top of the one the server has', async () => {
    const sopa = await ws.recipes.save(draft({ name: 'Sopa' }));
    const tacos = await ws.recipes.save(draft({ name: 'Tacos' }));
    const plan = await ws.plans.accept(dinnerPlan(sopa.uid));
    await ws.engine.runCycle();

    await ws.plans.setMeal(plan.uid, SLOT, tacos.uid);
    const result = await ws.engine.runCycle();

    expect(result).toMatchObject({ outcome: 'completed', failed: 0 });
    const put = ws.server.callsTo('PUT', '/pantry-plans/').at(-1);
    expect(put?.body).toMatchObject({
      baseVersion: 1,
      data: { meals: [{ recipeUid: tacos.uid }] },
    });
    expect(await stored(plan.uid)).toMatchObject({
      version: 2,
      syncState: 'synced',
      meals: [{ recipeUid: tacos.uid, recipeName: 'Tacos' }],
    });
  });

  it('deleting a synced plan sends DELETE with its version and the plan leaves the device', async () => {
    const plan = await ws.plans.accept(dinnerPlan(null));
    await ws.engine.runCycle();

    await ws.plans.remove(plan.uid);
    expect(await ws.plans.list()).toEqual([]);
    await ws.engine.runCycle();

    const [call] = ws.server.callsTo('DELETE', '/pantry-plans/');
    expect(call?.path).toBe(`/pantry-plans/${plan.uid}`);
    expect(call?.query.get('baseVersion')).toBe('1');
    expect(ws.server.records.get(plan.uid)?.deletedAt).not.toBeNull();
    expect(await ws.outbox()).toEqual([]);
  });

  it('a plan made on another device arrives through the feed', async () => {
    const sopa = await ws.recipes.save(draft({ name: 'Sopa' }));
    await ws.engine.runCycle();
    const uid = '22222222-2222-4222-8222-222222222222';
    ws.server.remoteUpsert(
      uid,
      {
        ...dinnerPlan(sopa.uid, { name: 'Del otro dispositivo' }),
        meals: [{ ...SLOT, recipeUid: sopa.uid, recipeName: 'Sopa' }],
      },
      'pantry-plan',
    );

    await ws.engine.runCycle();

    expect(await stored(uid)).toMatchObject({
      name: 'Del otro dispositivo',
      version: 1,
      syncState: 'synced',
      meals: [{ recipeUid: sopa.uid, recipeName: 'Sopa' }],
    });
  });

  it('REFERENCE_NOT_FOUND: the refusal is kept and shown as a sync problem, not lost', async () => {
    const mole = ws.server.publishForeign({ name: 'Mole de olla', mealTypes: ['cena'] });
    await ws.savedRecipes.save(mole);
    await ws.engine.runCycle();
    const plan = await ws.plans.accept(dinnerPlan(mole.uid));
    // Its author makes it private before this device sends the plan or learns about it.
    ws.server.hideForeign(mole.uid);

    const result = await ws.engine.runCycle();

    expect(result).toMatchObject({ failed: 1 });
    expect(await ws.outbox()).toMatchObject([
      {
        entity: 'pantry-plan',
        uid: plan.uid,
        status: 'failed',
        lastErrorCode: 'REFERENCE_NOT_FOUND',
      },
      // Its shopping list was not sent: it waits for the plan.
      { entity: 'shopping-list', status: 'pending', attempts: 0 },
    ]);
    expect(ws.server.callsTo('PUT', '/shopping-lists/')).toEqual([]);
    expect(await problems()).toMatchObject([
      {
        entity: 'pantry-plan',
        uid: plan.uid,
        action: 'save',
        status: 'failed',
        code: 'REFERENCE_NOT_FOUND',
        message: 'Esta receta ya no está disponible.',
        recordName: 'Cena del lunes',
      },
    ]);
    // The plan stays on the device as the user left it.
    expect(await stored(plan.uid)).toMatchObject({
      syncState: 'pending',
      meals: [{ recipeUid: mole.uid, recipeName: 'Mole de olla' }],
    });

    // Fixing the slot replaces the refused change, and this time it goes through.
    await ws.plans.setMeal(plan.uid, SLOT, null);
    const retry = await ws.engine.runCycle();

    expect(retry).toMatchObject({ outcome: 'completed', failed: 0 });
    expect(await problems()).toEqual([]);
    expect(await stored(plan.uid)).toMatchObject({ version: 1, syncState: 'synced' });
  });

  it('a slot left as it was is accepted by the server even if its recipe disappeared', async () => {
    const sopa = await ws.recipes.save(draft({ name: 'Sopa' }));
    const tacos = await ws.recipes.save(draft({ name: 'Tacos', mealTypes: ['comida'] }));
    const plan = await ws.plans.accept(
      dinnerPlan(null, {
        mealTypes: ['comida', 'cena'],
        meals: [
          { date: '2026-12-07', mealType: 'comida', recipeUid: tacos.uid },
          { date: '2026-12-07', mealType: 'cena', recipeUid: sopa.uid },
        ],
      }),
    );
    await ws.engine.runCycle();
    await ws.recipes.remove(sopa.uid);
    await ws.engine.runCycle();

    await ws.plans.setMeal(plan.uid, { date: '2026-12-07', mealType: 'comida' }, null);
    const result = await ws.engine.runCycle();

    expect(result).toMatchObject({ outcome: 'completed', failed: 0 });
    expect(await stored(plan.uid)).toMatchObject({
      version: 2,
      meals: [
        { mealType: 'comida', recipeUid: null },
        { mealType: 'cena', recipeUid: sopa.uid, recipeName: 'Sopa' },
      ],
    });
  });

  it('a plan changed on two devices becomes a conflict the user can see', async () => {
    const plan = await ws.plans.accept(dinnerPlan(null));
    await ws.engine.runCycle();
    const server = ws.server.records.get(plan.uid);
    ws.server.remoteUpsert(
      plan.uid,
      { ...server?.data, name: 'Renombrado en otro dispositivo' },
      'pantry-plan',
    );
    const sopa = await ws.recipes.save(draft({ name: 'Sopa' }));
    await ws.plans.setMeal(plan.uid, SLOT, sopa.uid);

    const result = await ws.engine.runCycle();

    expect(result.conflicts).toBe(1);
    expect(await problems()).toMatchObject([
      { entity: 'pantry-plan', uid: plan.uid, status: 'conflict', recordName: 'Cena del lunes' },
    ]);
    // The user's version is not overwritten in silence.
    expect(await stored(plan.uid)).toMatchObject({
      name: 'Cena del lunes',
      syncState: 'conflict',
      meals: [{ recipeUid: sopa.uid }],
    });
  });
});
