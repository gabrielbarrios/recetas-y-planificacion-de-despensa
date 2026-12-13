// @vitest-environment node
import type { PlanInput } from '@despensa/types';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ZodError } from 'zod';
import { createTestWorkspace, draft, type TestWorkspace } from '@/test/harness';
import type { LocalPlan } from '../local/records';
import { PlanNotFoundError, PlanRecipesUnavailableError } from './plans-repository';

const NO_FILTERS = { durationMin: null, durationMax: null, difficulties: [], costs: [] };

function dayPlan(meals: PlanInput['meals'], overrides: Partial<PlanInput> = {}): PlanInput {
  return {
    name: 'Día 7 dic 2026',
    planType: 'day',
    startDate: '2026-12-07',
    endDate: '2026-12-07',
    mealTypes: ['comida', 'cena'],
    filters: NO_FILTERS,
    meals,
    ...overrides,
  };
}

describe('PlansRepository', () => {
  let ws: TestWorkspace;

  const stored = (uid: string) => ws.store.get<LocalPlan>('plans', uid);
  const all = () => ws.store.query<LocalPlan>('plans', { includeDeleted: true });

  beforeEach(async () => {
    ws = createTestWorkspace();
    await ws.catalog.seed();
  });

  afterEach(async () => {
    await ws.store.destroy();
  });

  it('accepting saves the plan on the device with the recipe names and queues it', async () => {
    const tacos = await ws.recipes.save(draft({ name: 'Tacos de pollo', mealTypes: ['comida'] }));
    await ws.engine.runCycle();
    ws.server.calls.length = 0;

    const plan = await ws.plans.accept(
      dayPlan([
        { date: '2026-12-07', mealType: 'comida', recipeUid: tacos.uid },
        { date: '2026-12-07', mealType: 'cena', recipeUid: null },
      ]),
    );

    expect(await stored(plan.uid)).toMatchObject({
      name: 'Día 7 dic 2026',
      planType: 'day',
      startDate: '2026-12-07',
      endDate: '2026-12-07',
      mealTypes: ['comida', 'cena'],
      version: 0,
      syncState: 'pending',
      deletedAt: null,
      meals: [
        {
          date: '2026-12-07',
          mealType: 'comida',
          recipeUid: tacos.uid,
          recipeName: 'Tacos de pollo',
        },
        { date: '2026-12-07', mealType: 'cena', recipeUid: null, recipeName: null },
      ],
    });
    const queue = await ws.outbox();
    // The plan first, then the shopping list generated with it.
    expect(queue).toMatchObject([
      { entity: 'pantry-plan', uid: plan.uid, type: 'upsert', baseVersion: 0, status: 'pending' },
      { entity: 'shopping-list', type: 'upsert', baseVersion: 0, status: 'pending' },
    ]);
    // The copied name stays on the device: the client never sends it.
    expect(JSON.stringify(queue[0]?.payload)).not.toContain('recipeName');
    // Nothing went to the network: the sync engine does that.
    expect(ws.server.calls).toEqual([]);
  });

  it('accepting removes the draft in the same step', async () => {
    await ws.planDrafts.save({
      step: 'review',
      meals: [],
      config: {
        name: 'Borrador',
        nameEdited: false,
        planType: 'day',
        startDate: '2026-12-07',
        endDate: '2026-12-07',
        mealTypes: ['cena'],
        filters: NO_FILTERS,
      },
    });

    await ws.plans.accept(dayPlan([{ date: '2026-12-07', mealType: 'cena', recipeUid: null }]));

    expect(await ws.planDrafts.current()).toBeNull();
  });

  it('refuses a plan the shared schema refuses, without saving anything', async () => {
    await expect(ws.plans.accept(dayPlan([], { endDate: '2026-12-09' }))).rejects.toBeInstanceOf(
      ZodError,
    );
    await expect(ws.plans.accept(dayPlan([], { mealTypes: [] }))).rejects.toBeInstanceOf(ZodError);
    await expect(
      ws.plans.accept(
        dayPlan([], { planType: 'custom', startDate: '2026-12-01', endDate: '2027-01-01' }),
      ),
    ).rejects.toBeInstanceOf(ZodError);

    expect(await all()).toEqual([]);
    expect(await ws.outbox()).toEqual([]);
  });

  it('refuses recipes that are not on this device, naming the slots, and keeps the draft', async () => {
    const tacos = await ws.recipes.save(draft({ name: 'Tacos', mealTypes: ['comida'] }));
    const gone = await ws.recipes.save(draft({ name: 'Sopa', mealTypes: ['cena'] }));
    await ws.recipes.remove(gone.uid);

    const attempt = ws.plans.accept(
      dayPlan([
        { date: '2026-12-07', mealType: 'comida', recipeUid: tacos.uid },
        { date: '2026-12-07', mealType: 'cena', recipeUid: gone.uid },
      ]),
    );

    await expect(attempt).rejects.toBeInstanceOf(PlanRecipesUnavailableError);
    await expect(attempt).rejects.toMatchObject({
      slots: [{ date: '2026-12-07', mealType: 'cena' }],
    });
    expect(await all()).toEqual([]);
  });

  it('accepts a saved recipe of somebody else, but not once it stopped being available', async () => {
    const mole = ws.server.publishForeign({ name: 'Mole de olla', mealTypes: ['comida'] });
    await ws.savedRecipes.save(mole);
    const meals: PlanInput['meals'] = [
      { date: '2026-12-07', mealType: 'comida', recipeUid: mole.uid },
    ];

    const plan = await ws.plans.accept(dayPlan(meals, { mealTypes: ['comida'] }));
    expect(plan.meals[0]?.recipeName).toBe('Mole de olla');

    await ws.savedRecipes.markUnavailable(mole.uid);
    await expect(ws.plans.accept(dayPlan(meals, { mealTypes: ['comida'] }))).rejects.toBeInstanceOf(
      PlanRecipesUnavailableError,
    );
  });

  it('changing one slot keeps the others and compacts with the pending creation', async () => {
    const tacos = await ws.recipes.save(draft({ name: 'Tacos', mealTypes: ['comida'] }));
    const sopa = await ws.recipes.save(draft({ name: 'Sopa de fideo', mealTypes: ['cena'] }));
    const plan = await ws.plans.accept(
      dayPlan([
        { date: '2026-12-07', mealType: 'comida', recipeUid: tacos.uid },
        { date: '2026-12-07', mealType: 'cena', recipeUid: null },
      ]),
    );

    const changed = await ws.plans.setMeal(
      plan.uid,
      { date: '2026-12-07', mealType: 'cena' },
      sopa.uid,
    );

    expect(changed.meals).toEqual([
      { date: '2026-12-07', mealType: 'comida', recipeUid: tacos.uid, recipeName: 'Tacos' },
      { date: '2026-12-07', mealType: 'cena', recipeUid: sopa.uid, recipeName: 'Sopa de fideo' },
    ]);
    const plans = (await ws.outbox()).filter((op) => op.entity === 'pantry-plan');
    expect(plans).toHaveLength(1);
    expect(plans[0]).toMatchObject({ type: 'upsert', baseVersion: 0 });
  });

  it('a slot whose recipe was deleted keeps its name and does not block other changes', async () => {
    const tacos = await ws.recipes.save(draft({ name: 'Tacos', mealTypes: ['comida'] }));
    const sopa = await ws.recipes.save(draft({ name: 'Sopa', mealTypes: ['cena'] }));
    const plan = await ws.plans.accept(
      dayPlan([
        { date: '2026-12-07', mealType: 'comida', recipeUid: tacos.uid },
        { date: '2026-12-07', mealType: 'cena', recipeUid: sopa.uid },
      ]),
    );
    await ws.recipes.remove(tacos.uid);

    const changed = await ws.plans.setMeal(
      plan.uid,
      { date: '2026-12-07', mealType: 'cena' },
      null,
    );

    expect(changed.meals).toEqual([
      { date: '2026-12-07', mealType: 'comida', recipeUid: tacos.uid, recipeName: 'Tacos' },
      { date: '2026-12-07', mealType: 'cena', recipeUid: null, recipeName: null },
    ]);
    // Putting the deleted recipe in another slot is a new reference: refused.
    await expect(
      ws.plans.setMeal(plan.uid, { date: '2026-12-07', mealType: 'cena' }, tacos.uid),
    ).rejects.toBeInstanceOf(PlanRecipesUnavailableError);
  });

  it('changing a slot of a plan that is not here fails', async () => {
    await expect(
      ws.plans.setMeal(
        '00000000-0000-4000-8000-000000000000',
        { date: '2026-12-07', mealType: 'cena' },
        null,
      ),
    ).rejects.toBeInstanceOf(PlanNotFoundError);
  });

  it('deleting a plan that never reached the server leaves nothing to send', async () => {
    const plan = await ws.plans.accept(
      dayPlan([{ date: '2026-12-07', mealType: 'cena', recipeUid: null }], { mealTypes: ['cena'] }),
    );

    await ws.plans.remove(plan.uid);

    expect(await all()).toEqual([]);
    expect(await ws.outbox()).toEqual([]);
  });

  it('lists plans by start date', async () => {
    const make = (startDate: string) =>
      ws.plans.accept(
        dayPlan([], { name: startDate, startDate, endDate: startDate, mealTypes: ['cena'] }),
      );
    await make('2026-12-20');
    await make('2026-11-02');
    await make('2026-12-07');

    const seen = await new Promise<LocalPlan[]>((resolve) => {
      const stop = ws.plans.observeAll((plans) => {
        resolve(plans);
        queueMicrotask(() => stop());
      });
    });

    expect(seen.map((plan) => plan.startDate)).toEqual(['2026-11-02', '2026-12-07', '2026-12-20']);
  });
});
