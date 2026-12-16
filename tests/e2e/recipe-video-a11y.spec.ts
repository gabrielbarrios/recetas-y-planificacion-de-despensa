/**
 * Accessibility of the recipe video (TASKS O.4): the form field with its
 * error, the detail with "Ver video", the dialog by keyboard, and no sideways
 * scroll. YouTube is stubbed. Runs on desktop and mobile.
 */
import { unique } from '../support/ids';
import { expect, expectNoAxeViolations, h1, signedIn, test } from './support/app';
import { apiCreateRecipe } from './support/recipes';

const ID = 'dQw4w9WgXcQ';

test.describe('recipe video accessibility', () => {
  test('form field, detail and dialog pass axe and work by keyboard', async ({ page }) => {
    await page.route(/youtube-nocookie\.com|youtube\.com|ytimg\.com|googlevideo\.com/, (route) =>
      route.fulfill({
        status: 200,
        contentType: 'text/html',
        body: '<!doctype html><title>stub</title>',
      }),
    );
    const user = await signedIn(page, 'videoaxe');
    const name = `Tinga con video ${unique()}`;
    const recipe = await apiCreateRecipe(user, { name, videoUrl: `https://youtu.be/${ID}` });

    // The form, with an invalid link reported.
    await page.goto(`/recetas/editar/?id=${recipe.uid}`);
    await expect(h1(page, 'Editar receta')).toBeVisible({ timeout: 20_000 });
    const field = page.getByRole('textbox', { name: /^Enlace de YouTube/ });
    await field.fill('no es un enlace');
    await field.blur();
    await expect(field).toHaveAttribute('aria-invalid', 'true');
    await expectNoAxeViolations(page, 'recipe form, invalid video link');

    // The detail, by keyboard: open, Escape, focus back.
    await page.goto(`/recetas/ver/?id=${recipe.uid}`);
    await expect(h1(page, name)).toBeVisible({ timeout: 20_000 });
    await expectNoAxeViolations(page, 'recipe detail with a video');
    const open = page.getByRole('button', { name: 'Ver video' });
    await open.focus();
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog', { name: `Video de ${name}` });
    await expect(dialog).toBeVisible();
    await expect
      .poll(() => dialog.evaluate((node) => node.contains(document.activeElement)))
      .toBe(true);
    await expectNoAxeViolations(page, 'video dialog');
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(open).toBeFocused();
  });
});
