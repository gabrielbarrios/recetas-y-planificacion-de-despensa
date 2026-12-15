/**
 * Accessibility of list sharing (TASKS N.6): the share dialog, the shared
 * page with the "marcado por" tags, its keyboard use, and the page for a link
 * that no longer works. Runs on desktop and mobile.
 */
import { unique } from '../support/ids';
import { apiUser, expect, expectNoAxeViolations, fillLogin, h1, test } from './support/app';
import {
  acceptPlanAndOpenShopping,
  product,
  seedShoppingRecipes,
  toggle,
} from './support/shopping';
import { expectSynced } from './support/recipes';

test.describe('shared shopping list accessibility', () => {
  test('share dialog and shared page pass axe and work by keyboard', async ({ page, context }) => {
    // Two sessions and seven axe passes: longer than the default budget.
    test.slow();
    const owner = await apiUser('axedueno');
    const member = await apiUser('axemiembro');
    const id = unique();
    const planName = `Lista axe ${id}`;
    await seedShoppingRecipes(owner, id);

    // The owner creates the plan (the helper signs in) and checks the milk.
    await acceptPlanAndOpenShopping(page, owner, planName);
    await toggle(page, '740 ml de leche', true);
    // Sharing needs the list on the server.
    await expectSynced(page);
    await expectNoAxeViolations(page, 'shopping, with a checked-by tag');

    // The dialog takes focus, and gives it back to its button on Escape.
    const share = page.getByRole('button', { name: 'Compartir lista' });
    await share.focus();
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog', { name: 'Compartir lista de compras' });
    await expect(dialog).toBeVisible();
    await expect
      .poll(() => dialog.evaluate((node) => node.contains(document.activeElement)))
      .toBe(true);
    await expectNoAxeViolations(page, 'share dialog, no link yet');
    await dialog.getByRole('button', { name: 'Crear enlace' }).click();
    const linkField = dialog.getByRole('textbox', { name: 'Enlace de la lista' });
    await expect(linkField).toHaveValue(/\/compartida\/\?t=/);
    const link = new URL(await linkField.inputValue());
    await expectNoAxeViolations(page, 'share dialog, with link');
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(share).toBeFocused();

    const memberContext = await context.browser()!.newContext({
      viewport: page.viewportSize() ?? undefined,
    });
    const second = await memberContext.newPage();
    try {
      await second.goto(link.pathname + link.search);
      await expect(h1(second, 'Inicia sesión')).toBeVisible({ timeout: 20_000 });
      await expectNoAxeViolations(second, 'sign-in asked by a shared link');
      await fillLogin(second, member.username, member.password);
      await second.getByRole('button', { name: 'Iniciar sesión' }).click();
      await expect(h1(second, planName)).toBeVisible({ timeout: 20_000 });
      await expect(second.getByRole('main')).toBeVisible();
      await expectNoAxeViolations(second, 'shared page');

      // Space checks a product; the tag and the progress follow.
      await product(second, '500 g de pollo').focus();
      await second.keyboard.press('Space');
      await expect(product(second, '500 g de pollo')).toBeChecked();
      await expect(second.getByText(`marcado por ${member.username}`)).toBeVisible();
      await expectNoAxeViolations(second, 'shared page, two tags');

      // No sideways scroll on the shared page.
      const overflow = await second.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow).toBeLessThanOrEqual(0);

      // A link that does not exist.
      await second.goto(`/compartida/?t=${'B'.repeat(43)}`);
      await expect(h1(second, 'Este enlace ya no está disponible')).toBeVisible({
        timeout: 20_000,
      });
      await expectNoAxeViolations(second, 'shared link no longer available');
    } finally {
      await memberContext.close();
    }
  });
});
