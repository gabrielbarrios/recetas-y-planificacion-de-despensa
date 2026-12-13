/**
 * Phase 4 main flows against the real backend (TASKS 4.10): generate a plan,
 * handle the shortage, change a slot, accept, find it in Despensa and Home,
 * resume a draft, and create and delete without connection.
 * Functional: runs on the desktop project only.
 */
import { unique } from '../support/ids';
import { apiUser, expect, expectInApp, h1, test } from './support/app';
import { expectSynced, serverChanges } from './support/recipes';
import {
  configurePlan,
  openNewPlan,
  reviewHeading,
  searchSlotButtons,
  seedRecipes,
  serverPlans,
} from './support/plans';

test.describe('pantry plans against the real backend', () => {
  test('a week plan: shortage, repetitions, one slot changed by hand, accepted and listed', async ({
    page,
  }) => {
    const user = await apiUser('plan');
    const id = unique();
    await seedRecipes(user, id, { cena: 3, comida: 1 });
    const name = `Semana de prueba ${id}`;

    await openNewPlan(page, user);
    await configurePlan(page, { type: 'Una semana', mealTypes: ['Cena'], name });

    // Three dinners for seven days: the app says how many are missing.
    await expect(
      page.getByRole('heading', { level: 2, name: 'No hay suficientes recetas distintas' }),
    ).toBeVisible();
    await expect(page.getByText('Faltan 4 recetas para llenar el plan sin repetir')).toBeVisible();
    await expect(page.getByText('Cena: faltan 4 de 7')).toBeVisible();
    await page.getByRole('button', { name: 'Continuar con repeticiones' }).click();

    await expect(reviewHeading(page)).toBeVisible();
    await expect(searchSlotButtons(page, 'Cena')).toHaveCount(7);
    await expect(page.getByText('Sin receta')).toHaveCount(0);

    // Any available recipe can be put in a slot by hand, whatever its meal type.
    const chosen = `comida 1 ${id}`;
    await searchSlotButtons(page, 'Cena').first().click();
    const picker = page.getByRole('dialog', { name: 'Elegir receta' });
    await expect(picker).toBeVisible();
    await picker.getByLabel(/Buscar receta por nombre/).fill('comida 1');
    await picker.getByRole('button', { name: chosen }).click();
    await expect(picker).toBeHidden();
    await expect(page.getByRole('table').getByText(chosen)).toBeVisible();

    await page.getByRole('button', { name: 'Aceptar plan' }).click();
    await expect(page.getByText('Plan creado')).toBeVisible();
    await expect(h1(page, name)).toBeVisible();
    await expect(page).toHaveURL(/\/despensa\/plan\/\?id=[0-9a-f-]{36}$/);
    await expectSynced(page);

    // The server holds the same plan.
    const [plan] = await serverPlans(user);
    expect(plan).toMatchObject({ name, planType: 'week', mealTypes: ['cena'] });
    expect(plan?.meals).toHaveLength(7);
    expect(plan?.meals[0]).toMatchObject({ mealType: 'cena', recipeName: chosen });
    expect(plan?.meals.every((meal) => meal.recipeUid !== null)).toBe(true);

    // Listed in Despensa and, being current, in Home.
    await page.goto('/despensa/');
    await expectInApp(page, 'Despensa');
    await expect(page.getByRole('link', { name })).toBeVisible();
    await page.goto('/');
    await expectInApp(page);
    await expect(page.getByRole('link', { name })).toBeVisible();
  });

  test('a draft survives closing the app and can be resumed', async ({ page }) => {
    const user = await apiUser('borrador');
    const id = unique();
    await seedRecipes(user, id, { comida: 2 });

    await openNewPlan(page, user);
    await configurePlan(page, { type: 'Un día', mealTypes: ['Comida'], name: `Borrador ${id}` });
    await expect(reviewHeading(page)).toBeVisible();

    await page.goto('/despensa/');
    await expectInApp(page, 'Despensa');
    await expect(page.getByText('Tienes un plan sin terminar')).toBeVisible();
    await page.getByRole('link', { name: 'Continuar plan' }).click();
    await page.getByRole('button', { name: 'Continuar plan' }).click();
    await expect(reviewHeading(page)).toBeVisible();
    await expect(page.getByRole('textbox', { name: 'Nombre del plan' })).toHaveValue(
      `Borrador ${id}`,
    );
    // Nothing was sent: a draft lives on the device only.
    expect(await serverPlans(user)).toEqual([]);
  });

  test('a plan accepted offline is sent on reconnecting, and deleting it reaches the server', async ({
    page,
    context,
  }) => {
    const user = await apiUser('sinred');
    const id = unique();
    await seedRecipes(user, id, { desayuno: 1 });
    const name = `Día sin red ${id}`;

    await openNewPlan(page, user);
    await expectSynced(page);
    await context.setOffline(true);
    await configurePlan(page, { type: 'Un día', mealTypes: ['Desayuno'], name });
    await expect(reviewHeading(page)).toBeVisible();
    await page.getByRole('button', { name: 'Aceptar plan' }).click();
    await expect(page.getByText('Plan creado en este dispositivo')).toBeVisible();
    await expect(h1(page, name)).toBeVisible();
    expect(await serverPlans(user)).toEqual([]);

    await context.setOffline(false);
    await expectSynced(page);
    expect((await serverPlans(user)).map((plan) => plan.name)).toEqual([name]);

    await page.goto('/despensa/');
    await expectInApp(page, 'Despensa');
    await page.getByRole('button', { name: `Eliminar plan «${name}»` }).click();
    const confirm = page.getByRole('alertdialog', { name: `¿Eliminar el plan «${name}»?` });
    await expect(confirm).toBeVisible();
    await confirm.getByRole('button', { name: 'Eliminar plan' }).click();
    await expect(page.getByText('Plan eliminado')).toBeVisible();
    await expect(page.getByRole('link', { name })).toHaveCount(0);
    await expectSynced(page);
    const plans = (await serverChanges(user)).filter((change) => change.entity === 'pantry-plan');
    expect(plans).toHaveLength(1);
    expect(plans[0]?.deletedAt).not.toBeNull();
  });
});
