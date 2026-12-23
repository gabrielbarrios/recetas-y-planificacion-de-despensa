/**
 * Accessibility of recipe sharing (TASKS P.3): the share dialog, the shared
 * page for a visitor without an account, keyboard use, no sideways scroll,
 * and the page for a link that no longer works. Runs on desktop and mobile.
 */
import { unique } from '../support/ids';
import {
  apiUser,
  expect,
  expectInApp,
  expectNoAxeViolations,
  h1,
  signIn,
  test,
} from './support/app';
import { apiCreateRecipe, expectSynced } from './support/recipes';

test.describe('shared recipe accessibility', () => {
  test('share dialog and shared page pass axe and work by keyboard', async ({ page, context }) => {
    test.slow();
    const owner = await apiUser('recaxe');
    const name = `Chiles en nogada ${unique()}`;
    const recipe = await apiCreateRecipe(owner, { name, visibility: 'private' });

    await signIn(page, owner);
    await expectInApp(page);
    await page.goto(`/recetas/ver/?id=${recipe.uid}`);
    await expect(h1(page, name)).toBeVisible({ timeout: 20_000 });
    await expectSynced(page);

    const share = page.getByRole('button', { name: 'Compartir receta', exact: true });
    await share.focus();
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog', { name: 'Compartir receta' });
    await expect(dialog).toBeVisible();
    await expect
      .poll(() => dialog.evaluate((node) => node.contains(document.activeElement)))
      .toBe(true);
    await expectNoAxeViolations(page, 'share recipe dialog, no link yet');
    await dialog.getByRole('button', { name: 'Crear enlace' }).click();
    const field = dialog.getByRole('textbox', { name: 'Enlace de la receta' });
    await expect(field).toHaveValue(/\/receta-compartida\/\?t=/);
    const link = new URL(await field.inputValue());
    await expectNoAxeViolations(page, 'share recipe dialog, with link');
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(share).toBeFocused();

    const visitorContext = await context.browser()!.newContext({
      viewport: page.viewportSize() ?? undefined,
    });
    const visitor = await visitorContext.newPage();
    try {
      await visitor.goto(link.pathname + link.search);
      await expect(h1(visitor, name)).toBeVisible({ timeout: 20_000 });
      await expect(visitor.getByRole('main')).toBeVisible();
      await expectNoAxeViolations(visitor, 'shared recipe, visitor without account');
      const overflow = await visitor.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow).toBeLessThanOrEqual(0);

      // The main action is reachable and works by keyboard.
      const save = visitor.getByRole('button', { name: 'Guardar en mis recetas' });
      await save.focus();
      await visitor.keyboard.press('Enter');
      await expect(h1(visitor, 'Inicia sesión')).toBeVisible();
      await expectNoAxeViolations(visitor, 'sign-in asked by a shared recipe');

      await visitor.goto(`/receta-compartida/?t=${'C'.repeat(43)}`);
      await expect(h1(visitor, 'Este enlace ya no está disponible')).toBeVisible({
        timeout: 20_000,
      });
      await expectNoAxeViolations(visitor, 'shared recipe link no longer available');
    } finally {
      await visitorContext.close();
    }
  });
});
