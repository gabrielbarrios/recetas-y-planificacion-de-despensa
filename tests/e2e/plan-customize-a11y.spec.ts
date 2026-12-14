/**
 * Accessibility of the improvements of 13 Dec 2026 (TASKS M.5): axe on the
 * "Agregar comida" dialog and on the pantry review in its states, the review
 * by keyboard, and 375 px. Runs on the desktop and mobile projects.
 */
import { unique } from '../support/ids';
import { apiUser, expect, expectNoAxeViolations, test } from './support/app';
import { expectNoHorizontalOverflow } from './support/recipes';
import { acceptPlan, configurePlan, openNewPlan, reviewHeading } from './support/plans';
import { seedShoppingRecipes } from './support/shopping';

test.describe('axe and keyboard: meals per day and pantry review', () => {
  test('the add-meal dialog and the pantry review have no violations', async ({ page }) => {
    test.setTimeout(120_000);
    const user = await apiUser('axerevisar');
    const id = unique();
    await seedShoppingRecipes(user, id);
    const name = `Revisión accesible ${id}`;
    await openNewPlan(page, user);
    await configurePlan(page, { type: 'Un día', mealTypes: ['Desayuno', 'Comida'], name });
    await expect(reviewHeading(page)).toBeVisible();

    await page
      .getByRole('button', { name: /^Agregar comida al / })
      .first()
      .click();
    const choose = page.getByRole('dialog', { name: /^Agregar comida al / });
    await expect(choose).toBeVisible();
    await expectNoAxeViolations(page, 'add meal dialog');
    await page.keyboard.press('Escape');
    await expect(choose).toBeHidden();

    await acceptPlan(page, name);
    await expectNoAxeViolations(page, 'pantry review, nothing changed');
    await expectNoHorizontalOverflow(page, 'pantry review');

    // Keyboard only: exclude one product and bring it back.
    const exclude = page.getByRole('button', { name: 'No lo necesito: 500 g de pollo' });
    await exclude.focus();
    await page.keyboard.press('Enter');
    const restore = page.getByRole('button', { name: 'Volver a agregar: 500 g de pollo' });
    await expect(restore).toBeVisible();
    await expectNoAxeViolations(page, 'pantry review, one at home');
    await restore.focus();
    await page.keyboard.press('Enter');
    await expect(
      page.getByRole('button', { name: 'No lo necesito: 500 g de pollo' }),
    ).toBeVisible();

    // An invalid extra shows its errors accessibly.
    await page.getByRole('button', { name: 'Agregar a la lista' }).click();
    await expect(page.getByRole('combobox', { name: 'Ingrediente' })).toHaveAttribute(
      'aria-invalid',
      'true',
    );
    await expectNoAxeViolations(page, 'pantry review, form with errors');
    await page.setViewportSize({ width: 375, height: 800 });
    await expectNoHorizontalOverflow(page, 'pantry review, form with errors');
  });
});
