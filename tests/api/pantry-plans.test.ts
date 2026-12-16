/**
 * Pantry plans (API_SPECIFICATION §7, TASKS 4.3): the idempotent write, its
 * validation, the order of what comes back and, above all, which recipes a
 * plan may point at and what a plan may reveal about them.
 */
import { planSchema } from '@despensa/validation';
import type { Plan, Recipe } from '@despensa/types';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  ISO_RE,
  allChanges,
  createUser,
  detailPaths,
  expectError,
  lastSeq,
  type TestUser,
} from '../support/api';
import { uuid } from '../support/ids';
import {
  PLAN_KEYS,
  PLAN_MEAL_KEYS,
  createPlan,
  deletePlan,
  meal,
  planData,
  putPlan,
} from '../support/plans';
import { deleteSaved, saveRecipe } from '../support/public-recipes';
import {
  changesOf,
  createRecipe,
  deleteResource,
  getRecipe,
  putRecipe,
  recipeData,
} from '../support/recipes';

let planner: TestUser;
let cook: TestUser;
let other: TestUser;

beforeAll(async () => {
  [planner, cook, other] = await Promise.all([
    createUser('PlanOwner'),
    createUser('PlanCook'),
    createUser('PlanOther'),
  ]);
});

const DAY = '2026-12-07';

/** A one-day plan whose only slot holds that recipe. */
const dayWith = (recipeUid: string | null, overrides: Record<string, unknown> = {}) =>
  planData({ meals: [meal(DAY, 'comida', recipeUid)], ...overrides });

async function updateRecipe(
  token: string,
  recipe: Recipe,
  changes: Record<string, unknown>,
): Promise<Recipe> {
  const current = (await getRecipe(token, recipe.uid)).body.data;
  const response = await putRecipe(
    token,
    recipeData({ name: current.name, visibility: current.visibility, ...changes }),
    { uid: recipe.uid, baseVersion: current.version },
  );
  expect(response.status).toBe(200);
  return response.body.data;
}

async function removeRecipe(token: string, recipe: Recipe): Promise<void> {
  const current = (await getRecipe(token, recipe.uid)).body.data;
  expect((await deleteResource('recipes', token, recipe.uid, current.version)).status).toBe(204);
}

describe('PUT /pantry-plans/:uid', () => {
  it('creates a plan with the documented shape and the names of its recipes', async () => {
    const recipe = await createRecipe(planner.jwt, { name: 'Pollo con arroz del plan' });
    const data = planData({
      name: '  Semana del 7 dic 2026  ',
      planType: 'week',
      startDate: '2026-12-07',
      endDate: '2026-12-13',
      mealTypes: ['cena', 'comida'],
      filters: { durationMin: 30, durationMax: 120, difficulties: ['easy'], costs: ['low'] },
      meals: [meal('2026-12-07', 'comida', recipe.uid), meal('2026-12-08', 'cena')],
    });
    const response = await putPlan(planner.jwt, data);

    expect(response.status).toBe(201);
    const plan = response.body.data;
    expect(() => planSchema.strict().parse(plan)).not.toThrow();
    expect(Object.keys(plan).sort()).toEqual(PLAN_KEYS);
    for (const slot of plan.meals) expect(Object.keys(slot).sort()).toEqual(PLAN_MEAL_KEYS);
    expect(plan.updatedAt).toMatch(ISO_RE);
    expect(plan).toMatchObject({
      uid: response.uid,
      version: 1,
      deletedAt: null,
      name: 'Semana del 7 dic 2026',
      planType: 'week',
      startDate: '2026-12-07',
      endDate: '2026-12-13',
      // Catalog order, not the order of the request.
      mealTypes: ['comida', 'cena'],
      filters: { durationMin: 30, durationMax: 120, difficulties: ['easy'], costs: ['low'] },
      meals: [
        {
          date: '2026-12-07',
          mealType: 'comida',
          seq: 0,
          recipeUid: recipe.uid,
          recipeName: 'Pollo con arroz del plan',
        },
        { date: '2026-12-08', mealType: 'cena', seq: 0, recipeUid: null, recipeName: null },
      ],
    });
  });

  it('fills in empty filters and accepts a plan without meals', async () => {
    const response = await putPlan(planner.jwt, planData({ meals: [] }));

    expect(response.status).toBe(201);
    expect(response.body.data.filters).toEqual({
      durationMin: null,
      durationMax: null,
      difficulties: [],
      costs: [],
    });
    expect(response.body.data.meals).toEqual([]);
  });

  it('returns the meals by date and then by the catalog order of the meal type', async () => {
    const response = await putPlan(
      planner.jwt,
      planData({
        planType: 'custom',
        startDate: '2026-12-07',
        endDate: '2026-12-09',
        mealTypes: ['cena', 'desayuno', 'comida'],
        meals: [
          meal('2026-12-09', 'desayuno'),
          meal('2026-12-07', 'cena'),
          meal('2026-12-08', 'comida'),
          meal('2026-12-07', 'desayuno'),
          meal('2026-12-07', 'comida'),
        ],
      }),
    );

    expect(response.status).toBe(201);
    expect(response.body.data.mealTypes).toEqual(['desayuno', 'comida', 'cena']);
    expect(response.body.data.meals.map((slot) => `${slot.date} ${slot.mealType}`)).toEqual([
      '2026-12-07 desayuno',
      '2026-12-07 comida',
      '2026-12-07 cena',
      '2026-12-08 comida',
      '2026-12-09 desayuno',
    ]);
  });

  it('replaces the whole plan on update and takes one sequence number', async () => {
    const first = await createRecipe(planner.jwt);
    const second = await createRecipe(planner.jwt);
    const created = await putPlan(planner.jwt, dayWith(first.uid));
    const before = await lastSeq(planner.jwt);

    const updated = await putPlan(
      planner.jwt,
      planData({
        name: 'Plan renombrado',
        planType: 'custom',
        startDate: DAY,
        endDate: '2026-12-08',
        mealTypes: ['comida', 'cena'],
        meals: [meal('2026-12-08', 'cena', second.uid), meal(DAY, 'comida')],
      }),
      { uid: created.uid, baseVersion: 1 },
    );

    expect(updated.status).toBe(200);
    expect(updated.body.data).toMatchObject({
      uid: created.uid,
      version: 2,
      name: 'Plan renombrado',
      planType: 'custom',
      endDate: '2026-12-08',
      mealTypes: ['comida', 'cena'],
      meals: [
        { date: DAY, mealType: 'comida', seq: 0, recipeUid: null, recipeName: null },
        {
          date: '2026-12-08',
          mealType: 'cena',
          seq: 0,
          recipeUid: second.uid,
          recipeName: second.name,
        },
      ],
    });
    expect(await lastSeq(planner.jwt)).toBe(before + 1);
  });

  it('repeating the same operation answers the same record without a new version', async () => {
    const first = await putPlan(planner.jwt, planData());
    const before = await lastSeq(planner.jwt);
    const again = await putPlan(planner.jwt, planData({ name: 'Otro nombre' }), {
      uid: first.uid,
      opId: first.opId,
    });

    expect(again.status).toBe(200);
    expect(again.body.data).toEqual(first.body.data);
    expect(await lastSeq(planner.jwt)).toBe(before);
  });

  it('answers 409 with the current plan when the base version is stale', async () => {
    const plan = await createPlan(planner.jwt, { name: 'Plan vigente' });
    const stale = await putPlan(planner.jwt, planData({ name: 'Plan viejo' }), {
      uid: plan.uid,
      baseVersion: 5,
    });

    const error = expectError(stale, 409, 'VERSION_CONFLICT');
    expect((error.details as { current: Plan }).current).toEqual(plan);
  });

  it('needs the idempotency key and a known uid when it claims a version', async () => {
    expectError(await putPlan(planner.jwt, planData(), { opId: null }), 400, 'BAD_REQUEST');
    expectError(await putPlan(planner.jwt, planData(), { baseVersion: 1 }), 404, 'NOT_FOUND');
  });
});

describe('validation of a plan', () => {
  const cases: [string, Record<string, unknown>, string][] = [
    ['an empty name', { name: '   ' }, 'name'],
    ['a name over 80 characters', { name: 'x'.repeat(81) }, 'name'],
    ['an unknown plan type', { planType: 'month' }, 'planType'],
    ['a date that does not exist', { startDate: '2026-02-30', endDate: '2026-02-30' }, 'startDate'],
    ['an end before the start', { planType: 'custom', endDate: '2026-12-06' }, 'endDate'],
    ['a day plan that lasts two days', { endDate: '2026-12-08' }, 'endDate'],
    ['a week plan that is not seven days', { planType: 'week', endDate: '2026-12-12' }, 'endDate'],
    ['a custom plan of 32 days', { planType: 'custom', endDate: '2027-01-07' }, 'endDate'],
    ['no meal types', { mealTypes: [], meals: [] }, 'mealTypes'],
    [
      'a meal type that is not in the catalog',
      { mealTypes: ['comida', 'tentempie'] },
      'mealTypes.1',
    ],
    ['a meal outside the dates', { meals: [meal('2026-12-08', 'comida')] }, 'meals.0.date'],
    ['a meal of a type the plan does not have', { meals: [meal(DAY, 'cena')] }, 'meals.0.mealType'],
    [
      'two meals in the same slot',
      { meals: [meal(DAY, 'comida'), meal(DAY, 'comida')] },
      'meals.1',
    ],
    [
      'two complementos in the same slot',
      {
        mealTypes: ['comida', 'complemento'],
        meals: [meal(DAY, 'complemento', null, 1), meal(DAY, 'complemento', null, 1)],
      },
      'meals.1',
    ],
    [
      'a seq past the last complemento of the day',
      { mealTypes: ['complemento'], meals: [meal(DAY, 'complemento', null, 5)] },
      'meals.0.seq',
    ],
    ['a negative seq', { meals: [meal(DAY, 'comida', null, -1)] }, 'meals.0.seq'],
    [
      'a recipe uid that is not a UUID',
      { meals: [meal(DAY, 'comida', 'receta')] },
      'meals.0.recipeUid',
    ],
    ['meals that are not a list', { meals: null }, 'meals'],
    [
      'inverted duration filters',
      { filters: { durationMin: 90, durationMax: 30 } },
      'filters.durationMax',
    ],
    [
      'an unknown difficulty filter',
      { filters: { difficulties: ['extreme'] } },
      'filters.difficulties.0',
    ],
  ];

  it.each(cases)('refuses %s', async (_label, overrides, path) => {
    const before = await lastSeq(planner.jwt);
    const response = await putPlan(planner.jwt, planData(overrides));

    expectError(response, 422, 'VALIDATION_ERROR');
    expect(detailPaths(response)).toContain(path);
    // A refused write takes no sequence number.
    expect(await lastSeq(planner.jwt)).toBe(before);
  });

  it('accepts the longest custom plan: 31 days', async () => {
    const response = await putPlan(
      planner.jwt,
      planData({
        planType: 'custom',
        endDate: '2027-01-06',
        meals: [meal('2027-01-06', 'comida')],
      }),
    );
    expect(response.status).toBe(201);
    expect(response.body.data.endDate).toBe('2027-01-06');
  });
});

describe('complementos: several slots of the same type in one day', () => {
  it('round-trips three complementos of the same day with their seq, in order', async () => {
    const [first, second, third] = await Promise.all([
      createRecipe(planner.jwt, { name: 'Guacamole del plan', mealTypes: ['complemento'] }),
      createRecipe(planner.jwt, { name: 'Arroz rojo del plan', mealTypes: ['complemento'] }),
      createRecipe(planner.jwt, { name: 'Frijoles charros del plan', mealTypes: ['complemento'] }),
    ]);
    const response = await putPlan(
      planner.jwt,
      planData({
        planType: 'custom',
        endDate: '2026-12-08',
        mealTypes: ['complemento', 'comida'],
        meals: [
          meal(DAY, 'complemento', third.uid, 2),
          meal('2026-12-08', 'complemento', first.uid, 0),
          meal(DAY, 'comida'),
          meal(DAY, 'complemento', first.uid, 0),
          meal(DAY, 'complemento', second.uid, 1),
        ],
      }),
    );

    expect(response.status).toBe(201);
    const plan = response.body.data;
    expect(() => planSchema.strict().parse(plan)).not.toThrow();
    // Complemento sorts after every other meal type of the catalog.
    expect(plan.mealTypes).toEqual(['comida', 'complemento']);
    expect(plan.meals).toEqual([
      { date: DAY, mealType: 'comida', seq: 0, recipeUid: null, recipeName: null },
      { date: DAY, mealType: 'complemento', seq: 0, recipeUid: first.uid, recipeName: first.name },
      {
        date: DAY,
        mealType: 'complemento',
        seq: 1,
        recipeUid: second.uid,
        recipeName: second.name,
      },
      { date: DAY, mealType: 'complemento', seq: 2, recipeUid: third.uid, recipeName: third.name },
      {
        date: '2026-12-08',
        mealType: 'complemento',
        seq: 0,
        recipeUid: first.uid,
        recipeName: first.name,
      },
    ]);

    // The change feed carries the same slots.
    const plans = changesOf<Plan>((await allChanges(planner.jwt)).changes, 'pantry-plan');
    expect(plans.find((change) => change.uid === response.uid)?.record).toEqual(plan);
  });

  it('a missing seq is 0, and the same recipe may fill several complementos', async () => {
    const recipe = await createRecipe(planner.jwt, { mealTypes: ['complemento'] });
    const response = await putPlan(
      planner.jwt,
      planData({
        mealTypes: ['complemento'],
        meals: [meal(DAY, 'complemento', recipe.uid), meal(DAY, 'complemento', recipe.uid, 1)],
      }),
    );

    expect(response.status).toBe(201);
    expect(response.body.data.meals.map((slot) => slot.seq)).toEqual([0, 1]);
  });

  it('refuses a seq above 0 on a meal type that goes once a day', async () => {
    const before = await lastSeq(planner.jwt);
    const response = await putPlan(
      planner.jwt,
      planData({ meals: [meal(DAY, 'comida'), meal(DAY, 'comida', null, 1)] }),
    );

    const error = expectError(response, 422, 'VALIDATION_ERROR');
    expect(detailPaths(response)).toEqual(['meals.1.seq']);
    expect(error.details).toContainEqual({
      path: 'meals.1.seq',
      message: 'Ese tipo de comida solo puede ir una vez por día.',
    });
    expect(await lastSeq(planner.jwt)).toBe(before);
  });

  it('an untouched complemento keeps its old name; moving it to another seq is a new assignment', async () => {
    const user = await createUser('PlanComplemento');
    const recipe = await createRecipe(cook.jwt, {
      name: 'Salsa de antes',
      visibility: 'public',
      mealTypes: ['complemento'],
    });
    await saveRecipe(user.jwt, recipe.uid);
    const base = { mealTypes: ['complemento'] };
    const created = await putPlan(
      user.jwt,
      planData({ ...base, meals: [meal(DAY, 'complemento', recipe.uid, 1)] }),
    );
    expect(created.status).toBe(201);

    await updateRecipe(cook.jwt, recipe, { name: 'Salsa secreta', visibility: 'private' });

    // Same date, type and seq: accepted as it was.
    const kept = await putPlan(
      user.jwt,
      planData({
        ...base,
        name: 'Plan con salsa',
        meals: [meal(DAY, 'complemento'), meal(DAY, 'complemento', recipe.uid, 1)],
      }),
      { uid: created.uid, baseVersion: 1 },
    );
    expect(kept.status).toBe(200);
    expect(kept.text).not.toContain('Salsa secreta');
    expect(kept.body.data.meals[1]).toEqual({
      date: DAY,
      mealType: 'complemento',
      seq: 1,
      recipeUid: recipe.uid,
      recipeName: 'Salsa de antes',
    });

    // The same recipe in seq 2 of that day was never in the plan: refused.
    const moved = await putPlan(
      user.jwt,
      planData({ ...base, meals: [meal(DAY, 'complemento', recipe.uid, 2)] }),
      { uid: created.uid, baseVersion: 2 },
    );
    expectError(moved, 422, 'REFERENCE_NOT_FOUND');
    expect(detailPaths(moved)).toEqual(['meals.0.recipeUid']);
  });
});

describe('DELETE /pantry-plans/:uid', () => {
  it('soft deletes the plan; deleting again is a no-op and writing to it a conflict', async () => {
    const plan = await createPlan(planner.jwt);

    expectError(await deletePlan(planner.jwt, plan.uid, 9), 409, 'VERSION_CONFLICT');
    expectError(await deletePlan(planner.jwt, plan.uid, null), 422, 'VALIDATION_ERROR');
    expect((await deletePlan(planner.jwt, plan.uid, plan.version)).status).toBe(204);
    expect((await deletePlan(planner.jwt, plan.uid, plan.version)).status).toBe(204);

    const revive = await putPlan(planner.jwt, planData(), { uid: plan.uid, baseVersion: 2 });
    const error = expectError(revive, 409, 'VERSION_CONFLICT');
    expect((error.details as { current: Plan }).current.deletedAt).not.toBeNull();
  });
});

describe('permissions of a plan', () => {
  it('needs a session', async () => {
    const plan = await createPlan(planner.jwt);

    expectError(await putPlan(null, planData()), 401, 'UNAUTHENTICATED');
    expectError(await putPlan(null, planData(), { uid: plan.uid }), 401, 'UNAUTHENTICATED');
    expectError(await deletePlan(null, plan.uid, plan.version), 401, 'UNAUTHENTICATED');
  });

  it("another user's plan is a 404 for every write, and stays untouched", async () => {
    const recipe = await createRecipe(planner.jwt, { name: 'Tinga reservada del planeador' });
    const created = await putPlan(
      planner.jwt,
      dayWith(recipe.uid, { name: 'Plan privado de la casa' }),
    );
    const plan = created.body.data;

    const attempts = [
      // "Creating" under that uid would otherwise answer with the plan (a read).
      await putPlan(other.jwt, planData(), { uid: plan.uid }),
      await putPlan(other.jwt, planData(), { uid: plan.uid, baseVersion: plan.version }),
      // Replaying the owner's own operation id must not hand the record out either.
      await putPlan(other.jwt, planData(), { uid: plan.uid, opId: created.opId }),
      await deletePlan(other.jwt, plan.uid, plan.version),
    ];
    for (const response of attempts) {
      expectError(response, 404, 'NOT_FOUND');
      expect(response.text).not.toContain('Plan privado de la casa');
      expect(response.text).not.toContain('Tinga reservada');
    }

    // Still there, same version, for its owner.
    const again = await putPlan(planner.jwt, dayWith(recipe.uid), {
      uid: plan.uid,
      opId: created.opId,
    });
    expect(again.body.data).toEqual(plan);
  });

  it('the owner comes from the session: an owner sent in the body is ignored', async () => {
    const response = await putPlan(
      planner.jwt,
      planData({ owner: other.id, ownerId: other.id, uid: uuid(), version: 40 }),
    );
    expect(response.status).toBe(201);
    expect(response.body.data.version).toBe(1);

    const theirs = changesOf<Plan>((await allChanges(other.jwt)).changes, 'pantry-plan');
    expect(theirs.map((change) => change.uid)).not.toContain(response.uid);
  });
});

describe('recipes a plan may point at', () => {
  it('own recipes, private or public, and saved public recipes of others', async () => {
    const [mine, minePublic, theirs] = await Promise.all([
      createRecipe(planner.jwt, { name: 'Privada propia' }),
      createRecipe(planner.jwt, { name: 'Pública propia', visibility: 'public' }),
      createRecipe(cook.jwt, { name: 'Pública ajena guardada', visibility: 'public' }),
    ]);
    await saveRecipe(planner.jwt, theirs.uid);

    const response = await putPlan(
      planner.jwt,
      planData({
        mealTypes: ['desayuno', 'comida', 'cena'],
        meals: [
          meal(DAY, 'desayuno', mine.uid),
          meal(DAY, 'comida', minePublic.uid),
          meal(DAY, 'cena', theirs.uid),
        ],
      }),
    );

    expect(response.status).toBe(201);
    expect(response.body.data.meals.map((slot) => [slot.recipeUid, slot.recipeName])).toEqual([
      [mine.uid, 'Privada propia'],
      [minePublic.uid, 'Pública propia'],
      [theirs.uid, 'Pública ajena guardada'],
    ]);
  });

  it('refuses, with the same 422 and no trace of the recipe, everything else', async () => {
    const [hidden, notSaved, unsaved, deletedOwn, deletedTheirs, wentPrivate] = await Promise.all([
      createRecipe(cook.jwt, { name: 'Secreto: privada ajena' }),
      createRecipe(cook.jwt, { name: 'Secreto: pública sin guardar', visibility: 'public' }),
      createRecipe(cook.jwt, { name: 'Secreto: guardada y quitada', visibility: 'public' }),
      createRecipe(planner.jwt, { name: 'Secreto: propia eliminada' }),
      createRecipe(cook.jwt, { name: 'Secreto: ajena eliminada', visibility: 'public' }),
      createRecipe(cook.jwt, { name: 'Secreto: guardada y ahora privada', visibility: 'public' }),
    ]);
    // A link that was removed gives nothing back.
    const link = await saveRecipe(planner.jwt, unsaved.uid);
    expect((await deleteSaved(planner.jwt, link.uid, link.version)).status).toBe(204);
    // A live link does not help once the recipe is deleted or private again.
    await saveRecipe(planner.jwt, deletedTheirs.uid);
    await saveRecipe(planner.jwt, wentPrivate.uid);
    await removeRecipe(planner.jwt, deletedOwn);
    await removeRecipe(cook.jwt, deletedTheirs);
    await updateRecipe(cook.jwt, wentPrivate, { visibility: 'private' });

    const refused = [
      hidden.uid,
      notSaved.uid,
      unsaved.uid,
      deletedOwn.uid,
      deletedTheirs.uid,
      wentPrivate.uid,
      uuid(),
    ];
    const before = await lastSeq(planner.jwt);
    const bodies: unknown[] = [];
    for (const recipeUid of refused) {
      const response = await putPlan(planner.jwt, dayWith(recipeUid));
      const error = expectError(response, 422, 'REFERENCE_NOT_FOUND');
      expect(detailPaths(response)).toEqual(['meals.0.recipeUid']);
      expect(response.text).not.toContain('Secreto');
      bodies.push(error);
    }
    // Not one byte tells a private recipe from a deleted or a made-up one.
    for (const body of bodies) expect(body).toEqual(bodies[0]);
    expect(await lastSeq(planner.jwt)).toBe(before);
  });

  it('reports every failing slot and saves nothing of the plan', async () => {
    const mine = await createRecipe(planner.jwt);
    const hidden = await createRecipe(cook.jwt);
    const response = await putPlan(
      planner.jwt,
      planData({
        mealTypes: ['desayuno', 'comida', 'cena'],
        meals: [
          meal(DAY, 'desayuno', hidden.uid),
          meal(DAY, 'comida', mine.uid),
          meal(DAY, 'cena', uuid()),
        ],
      }),
    );

    expectError(response, 422, 'REFERENCE_NOT_FOUND');
    expect(detailPaths(response)).toEqual(['meals.0.recipeUid', 'meals.2.recipeUid']);
    const plans = changesOf<Plan>((await allChanges(planner.jwt)).changes, 'pantry-plan');
    expect(plans.map((change) => change.uid)).not.toContain(response.uid);
  });

  it('the name is the server’s: a forged recipeName is ignored, also on an empty slot', async () => {
    const mine = await createRecipe(planner.jwt, { name: 'Nombre verdadero' });
    const response = await putPlan(
      planner.jwt,
      planData({
        mealTypes: ['comida', 'cena'],
        meals: [
          { ...meal(DAY, 'comida', mine.uid), recipeName: 'Nombre falsificado' },
          { ...meal(DAY, 'cena'), recipeName: 'Receta fantasma' },
        ],
      }),
    );

    expect(response.status).toBe(201);
    expect(response.body.data.meals).toEqual([
      {
        date: DAY,
        mealType: 'comida',
        seq: 0,
        recipeUid: mine.uid,
        recipeName: 'Nombre verdadero',
      },
      { date: DAY, mealType: 'cena', seq: 0, recipeUid: null, recipeName: null },
    ]);

    // Nor on an update of a slot that stays as it is.
    const updated = await putPlan(
      planner.jwt,
      planData({
        meals: [{ ...meal(DAY, 'comida', mine.uid), recipeName: 'Nombre falsificado' }],
      }),
      { uid: response.uid, baseVersion: 1 },
    );
    expect(updated.body.data.meals[0]?.recipeName).toBe('Nombre verdadero');
  });

  it('a renamed recipe keeps its old name in an untouched slot and gets the new one when assigned again', async () => {
    const recipe = await createRecipe(planner.jwt, { name: 'Nombre de antes' });
    const created = await putPlan(
      planner.jwt,
      dayWith(recipe.uid, { mealTypes: ['comida', 'cena'] }),
    );
    await updateRecipe(planner.jwt, recipe, { name: 'Nombre de ahora' });

    const updated = await putPlan(
      planner.jwt,
      planData({
        mealTypes: ['comida', 'cena'],
        meals: [meal(DAY, 'comida', recipe.uid), meal(DAY, 'cena', recipe.uid)],
      }),
      { uid: created.uid, baseVersion: 1 },
    );

    expect(updated.status).toBe(200);
    expect(updated.body.data.meals.map((slot) => slot.recipeName)).toEqual([
      'Nombre de antes',
      'Nombre de ahora',
    ]);
  });
});

describe('a recipe of a plan is deleted or hidden', () => {
  it('the plan is not touched: same version, same uid and name, nothing in the feed', async () => {
    const theirs = await createRecipe(cook.jwt, { name: 'Pozole del plan', visibility: 'public' });
    const user = await createUser('PlanKeep');
    await saveRecipe(user.jwt, theirs.uid);
    const own = await createRecipe(user.jwt, { name: 'Frijoles del plan' });
    const created = await putPlan(
      user.jwt,
      planData({
        mealTypes: ['comida', 'cena'],
        meals: [meal(DAY, 'comida', theirs.uid), meal(DAY, 'cena', own.uid)],
      }),
    );
    expect(created.status).toBe(201);

    await updateRecipe(cook.jwt, theirs, { visibility: 'private' });
    await removeRecipe(user.jwt, own);

    const plans = changesOf<Plan>((await allChanges(user.jwt)).changes, 'pantry-plan');
    expect(plans).toHaveLength(1);
    expect(plans[0]?.record).toEqual(created.body.data);
    expect(plans[0]?.record?.meals).toEqual([
      {
        date: DAY,
        mealType: 'comida',
        seq: 0,
        recipeUid: theirs.uid,
        recipeName: 'Pozole del plan',
      },
      { date: DAY, mealType: 'cena', seq: 0, recipeUid: own.uid, recipeName: 'Frijoles del plan' },
    ]);
  });

  it('an untouched slot survives an edit of the plan, with the name it had', async () => {
    const user = await createUser('PlanEdit');
    const [hiddenLater, deletedLater] = await Promise.all([
      createRecipe(cook.jwt, { name: 'Birria de antes', visibility: 'public' }),
      createRecipe(cook.jwt, { name: 'Flan de antes', visibility: 'public' }),
    ]);
    await saveRecipe(user.jwt, hiddenLater.uid);
    await saveRecipe(user.jwt, deletedLater.uid);
    const base = {
      planType: 'custom',
      startDate: DAY,
      endDate: '2026-12-08',
      mealTypes: ['comida', 'cena'],
    };
    const created = await putPlan(
      user.jwt,
      planData({
        ...base,
        meals: [meal(DAY, 'comida', hiddenLater.uid), meal(DAY, 'cena', deletedLater.uid)],
      }),
    );
    expect(created.status).toBe(201);

    // The owner renames and hides one, deletes the other.
    await updateRecipe(cook.jwt, hiddenLater, { name: 'Birria secreta', visibility: 'private' });
    await removeRecipe(cook.jwt, deletedLater);

    // Renaming the plan and filling another day keeps both slots as they were.
    const fresh = await createRecipe(user.jwt, { name: 'Ensalada nueva' });
    const edited = await putPlan(
      user.jwt,
      planData({
        ...base,
        name: 'Plan editado',
        meals: [
          meal(DAY, 'comida', hiddenLater.uid),
          meal(DAY, 'cena', deletedLater.uid),
          meal('2026-12-08', 'comida', fresh.uid),
        ],
      }),
      { uid: created.uid, baseVersion: 1 },
    );

    expect(edited.status).toBe(200);
    expect(edited.text).not.toContain('Birria secreta');
    expect(edited.body.data.meals).toEqual([
      {
        date: DAY,
        mealType: 'comida',
        seq: 0,
        recipeUid: hiddenLater.uid,
        recipeName: 'Birria de antes',
      },
      {
        date: DAY,
        mealType: 'cena',
        seq: 0,
        recipeUid: deletedLater.uid,
        recipeName: 'Flan de antes',
      },
      {
        date: '2026-12-08',
        mealType: 'comida',
        seq: 0,
        recipeUid: fresh.uid,
        recipeName: 'Ensalada nueva',
      },
    ]);

    // Moving one of them to another slot is a new assignment: refused.
    const moved = await putPlan(
      user.jwt,
      planData({
        ...base,
        meals: [
          meal(DAY, 'comida', hiddenLater.uid),
          meal('2026-12-08', 'cena', deletedLater.uid),
          meal('2026-12-08', 'comida', hiddenLater.uid),
        ],
      }),
      { uid: created.uid, baseVersion: 2 },
    );
    expectError(moved, 422, 'REFERENCE_NOT_FOUND');
    expect(detailPaths(moved)).toEqual(['meals.1.recipeUid', 'meals.2.recipeUid']);
    expect(moved.text).not.toContain('Birria');

    // Once the slot is emptied the recipe cannot come back.
    const emptied = await putPlan(
      user.jwt,
      planData({ ...base, meals: [meal(DAY, 'comida'), meal(DAY, 'cena', deletedLater.uid)] }),
      { uid: created.uid, baseVersion: 2 },
    );
    expect(emptied.status).toBe(200);
    const back = await putPlan(
      user.jwt,
      planData({
        ...base,
        meals: [meal(DAY, 'comida', hiddenLater.uid), meal(DAY, 'cena', deletedLater.uid)],
      }),
      { uid: created.uid, baseVersion: 3 },
    );
    expectError(back, 422, 'REFERENCE_NOT_FOUND');
    expect(detailPaths(back)).toEqual(['meals.0.recipeUid']);
  });

  it('the exception belongs to that plan only: another plan cannot borrow the slot', async () => {
    const user = await createUser('PlanBorrow');
    const recipe = await createRecipe(cook.jwt, { name: 'Caldo prestado', visibility: 'public' });
    await saveRecipe(user.jwt, recipe.uid);
    const plan = await createPlan(user.jwt, { meals: [meal(DAY, 'comida', recipe.uid)] });
    await updateRecipe(cook.jwt, recipe, { visibility: 'private' });

    // Same slot, same recipe, but in a new plan of the same user…
    const copy = await putPlan(user.jwt, dayWith(recipe.uid));
    expectError(copy, 422, 'REFERENCE_NOT_FOUND');
    expect(copy.text).not.toContain('Caldo prestado');

    // …or in a plan of somebody who guessed the uids.
    const stranger = await putPlan(other.jwt, dayWith(recipe.uid), { uid: plan.uid });
    expectError(stranger, 404, 'NOT_FOUND');
    expect(stranger.text).not.toContain('Caldo prestado');
  });
});

describe('plans in the change feed', () => {
  it('carries the whole plan, as the PUT returned it, to its owner only', async () => {
    const user = await createUser('PlanFeed');
    const recipe = await createRecipe(user.jwt, { name: 'Enchiladas del feed' });
    const first = await putPlan(user.jwt, dayWith(recipe.uid));
    const second = await putPlan(user.jwt, planData({ name: 'Plan dos' }));
    const updated = await putPlan(user.jwt, dayWith(recipe.uid, { name: 'Plan uno, corregido' }), {
      uid: first.uid,
      baseVersion: 1,
    });

    const { changes } = await allChanges(user.jwt);
    const plans = changesOf<Plan>(changes, 'pantry-plan');
    // One entry per plan, with its last state, oldest change first.
    expect(plans.map((change) => change.uid)).toEqual([second.uid, first.uid]);
    expect(plans[0]?.record).toEqual(second.body.data);
    expect(plans[1]).toMatchObject({ version: 2, deletedAt: null });
    expect(plans[1]?.record).toEqual(updated.body.data);
    expect(() => planSchema.strict().parse(plans[1]?.record)).not.toThrow();
    expect(plans[1]?.changeSeq).toBe(await lastSeq(user.jwt));

    for (const stranger of [other, cook]) {
      const feed = await allChanges(stranger.jwt);
      const uids = feed.changes.map((change) => change.uid);
      expect(uids).not.toContain(first.uid);
      expect(uids).not.toContain(second.uid);
      expect(JSON.stringify(feed.changes)).not.toContain('Enchiladas del feed');
    }
  });

  it('a deleted plan travels as a deletion without record', async () => {
    const user = await createUser('PlanGone');
    const plan = await createPlan(user.jwt);
    const cursor = (await allChanges(user.jwt)).cursor;
    expect((await deletePlan(user.jwt, plan.uid, plan.version)).status).toBe(204);

    const plans = changesOf<Plan>((await allChanges(user.jwt, 200, cursor)).changes, 'pantry-plan');
    expect(plans).toHaveLength(1);
    expect(plans[0]).toMatchObject({ uid: plan.uid, version: 2, record: null });
    expect(plans[0]?.deletedAt).toMatch(ISO_RE);
  });
});
