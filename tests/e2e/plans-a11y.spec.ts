/**
 * Accessibility of the Phase 4 screens (TASKS 4.10): axe on the wizard, the
 * grid, the picker, the plan detail and the lists; the grid by keyboard; and
 * 375 px. Runs on the desktop and mobile projects.
 */
import { unique } from '../support/ids';
import { apiUser, expect, expectInApp, expectNoAxeViolations, h1, test } from './support/app';
import { expectNoHorizontalOverflow } from './support/recipes';
import {
  acceptPlan,
  configurePlan,
  openNewPlan,
  reviewHeading,
  searchSlotButtons,
  seedRecipes,
  shuffleSlotButtons,
} from './support/plans';

test.describe('axe and keyboard: pantry plans', () => {
  test('wizard, grid, picker, detail and lists have no violations', async ({ page }) => {
    // Ten axe scans over a week grid: well past the default budget.
    test.setTimeout(120_000);
    const user = await apiUser('axeplan');
    const id = unique();
    await seedRecipes(user, id, { comida: 2, cena: 9 });
    const name = `Plan accesible ${id}`;

    await openNewPlan(page, user);
    await expectNoAxeViolations(page, 'new plan, step 1 pristine');
    await page.getByRole('button', { name: 'Generar plan' }).click();
    await expect(page.getByText('Elige al menos un tipo de comida.').first()).toBeVisible();
    await expectNoAxeViolations(page, 'new plan, step 1 with errors');

    await configurePlan(page, { type: 'Una semana', mealTypes: ['Comida', 'Cena'], name });
    await expect(
      page.getByRole('heading', { level: 2, name: 'No hay suficientes recetas distintas' }),
    ).toBeVisible();
    await expectNoAxeViolations(page, 'new plan, shortage');
    await page.getByRole('button', { name: 'Continuar con repeticiones' }).click();
    await expect(reviewHeading(page)).toBeVisible();
    await expectNoAxeViolations(page, 'new plan, review grid');

    await searchSlotButtons(page, 'Cena').first().click();
    const picker = page.getByRole('dialog', { name: 'Elegir receta' });
    await expect(picker).toBeVisible();
    await expectNoAxeViolations(page, 'new plan, recipe picker');
    await page.keyboard.press('Escape');
    await expect(picker).toBeHidden();

    // Keyboard only: another recipe for one slot, announced without moving the focus.
    const shuffle = shuffleSlotButtons(page, 'Cena').first();
    await shuffle.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByText(/^Cena del .+: ahora es cena \d /).first()).toBeAttached();
    await expect(shuffle).toBeFocused();

    await page.getByRole('button', { name: 'Aceptar plan' }).focus();
    await page.keyboard.press('Enter');
    await expect(h1(page, 'Revisa tu despensa')).toBeVisible();
    await expectNoAxeViolations(page, 'pantry review after accepting');
    await page.getByRole('link', { name, exact: true }).click();
    await expect(h1(page, name)).toBeVisible();
    await expectNoAxeViolations(page, 'plan detail');

    await page.goto('/despensa/');
    await expectInApp(page, 'Despensa');
    await expect(page.getByRole('link', { name })).toBeVisible();
    await expectNoAxeViolations(page, 'pantry with a plan');
    await page.getByRole('button', { name: `Eliminar plan «${name}»` }).click();
    await expect(page.getByRole('alertdialog')).toBeVisible();
    await expectNoAxeViolations(page, 'pantry, delete dialog');
    await page.keyboard.press('Escape');

    await page.goto('/');
    await expectInApp(page);
    await expect(page.getByRole('link', { name })).toBeVisible();
    await expectNoAxeViolations(page, 'home with a plan');
  });

  test('375 px: the wizard, the grid and the detail do not scroll sideways', async ({ page }) => {
    const user = await apiUser('anchoplan');
    const id = unique();
    await seedRecipes(user, id, { comida: 7, cena: 7 });
    const name = `Plan angosto con un nombre bastante largo ${id}`;

    await page.setViewportSize({ width: 375, height: 800 });
    await openNewPlan(page, user);
    await expectNoHorizontalOverflow(page, 'new plan, step 1');
    await configurePlan(page, { type: 'Una semana', mealTypes: ['Comida', 'Cena'], name });
    await expect(reviewHeading(page)).toBeVisible();
    await expectNoHorizontalOverflow(page, 'new plan, review');
    await acceptPlan(page, name);
    await expectNoHorizontalOverflow(page, 'pantry review');
    await page.getByRole('link', { name, exact: true }).click();
    await expect(h1(page, name)).toBeVisible();
    await expectNoHorizontalOverflow(page, 'plan detail');
    await page.goto('/despensa/');
    await expectInApp(page, 'Despensa');
    await expectNoHorizontalOverflow(page, 'pantry with a plan');
  });
});
