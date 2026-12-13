/**
 * Accessibility of the Phase 5 screens (TASKS 5.8): axe on the shopping tab
 * in its states, tabs and checkboxes by keyboard, and 375 px.
 * Runs on the desktop and mobile projects.
 */
import { unique } from '../support/ids';
import { apiUser, expect, expectNoAxeViolations, test } from './support/app';
import { expectNoHorizontalOverflow } from './support/recipes';
import {
  acceptPlanAndOpenShopping,
  product,
  progress,
  seedShoppingRecipes,
  toggle,
} from './support/shopping';

test.describe('axe and keyboard: shopping list', () => {
  test('the shopping tab has no violations; tabs and marks work by keyboard', async ({ page }) => {
    test.setTimeout(120_000);
    const user = await apiUser('axecompras');
    const id = unique();
    await seedShoppingRecipes(user, id);
    await acceptPlanAndOpenShopping(page, user, `Compras accesibles ${id}`);
    await expectNoAxeViolations(page, 'shopping list, nothing bought');

    // Arrow keys move between the tabs and the URL follows.
    const shoppingTab = page.getByRole('tab', { name: 'Compras' });
    await shoppingTab.focus();
    await page.keyboard.press('ArrowLeft');
    await expect(page.getByRole('tab', { name: 'Plan' })).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('ArrowRight');
    await expect(shoppingTab).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('tabpanel', { name: 'Compras' })).toBeVisible();

    // Space marks a product; the focus stays on it and the progress follows.
    const milk = product(page, '740 ml de leche');
    await milk.focus();
    await page.keyboard.press('Space');
    await expect(milk).toBeChecked();
    await expect(milk).toBeFocused();
    await expect(progress(page)).toHaveText('1 de 3 comprados');
    await expect(page.getByRole('status').filter({ hasText: '1 de 3 comprados' })).toBeAttached();

    const origin = page.getByRole('button', { name: 'Ver origen de 740 ml de leche' });
    await origin.focus();
    await page.keyboard.press('Enter');
    await expect(origin).toHaveAttribute('aria-expanded', 'true');
    await expectNoAxeViolations(page, 'shopping list, one bought and origin open');

    await toggle(page, '500 g de pollo', true);
    await toggle(page, '2 piezas de jitomate', true);
    await expect(page.getByText('¡Todo comprado!')).toBeVisible();
    await expectNoAxeViolations(page, 'shopping list, complete');

    await toggle(page, 'Ocultar comprados', true);
    await expectNoAxeViolations(page, 'shopping list, bought hidden');
  });

  test('375 px: the shopping list does not scroll sideways', async ({ page }) => {
    const user = await apiUser('anchocompras');
    const id = unique();
    await seedShoppingRecipes(user, id);
    await page.setViewportSize({ width: 375, height: 800 });
    await acceptPlanAndOpenShopping(page, user, `Compras en pantalla angosta ${id}`);
    await expectNoHorizontalOverflow(page, 'shopping list');
    await page.getByRole('button', { name: 'Ver origen de 740 ml de leche' }).click();
    await expectNoHorizontalOverflow(page, 'shopping list, origin open');
  });
});
