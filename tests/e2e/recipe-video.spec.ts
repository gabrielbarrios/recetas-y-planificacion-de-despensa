/**
 * YouTube video of a recipe (TASKS O.4): the link is typed below
 * "Preparación", the detail opens it in a dialog whose player allows
 * fullscreen, and closing it stops the video and returns to the recipe where
 * it was. YouTube itself is stubbed: the test checks the player we build, not
 * YouTube's network. Functional: runs on the desktop project only.
 */
import type { Page } from '@playwright/test';
import { unique } from '../support/ids';
import { expect, h1, signedIn, test } from './support/app';
import { expectSynced, fillMinimalRecipe, saveRecipe, serverRecipes } from './support/recipes';

const ID = 'dQw4w9WgXcQ';
const WATCH = `https://www.youtube.com/watch?v=${ID}`;

/** An empty page in place of YouTube's player. */
async function stubYouTube(page: Page): Promise<void> {
  await page.route(/youtube-nocookie\.com|youtube\.com|ytimg\.com|googlevideo\.com/, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'text/html',
      body: '<!doctype html><title>stub</title>',
    }),
  );
}

const videoField = (page: Page) => page.getByRole('textbox', { name: /^Enlace de YouTube/ });

test.describe('recipe video', () => {
  test('a YouTube link is saved, opens in a fullscreen-capable dialog and closes back to the recipe', async ({
    page,
    context,
  }) => {
    await stubYouTube(page);
    const user = await signedIn(page, 'video');
    const name = `Pozole con video ${unique()}`;

    await page.goto('/recetas/nueva/');
    await expect(h1(page, 'Nueva receta')).toBeVisible();
    await fillMinimalRecipe(page, name);

    // The section comes after "Preparación".
    const headings = await page.getByRole('heading', { level: 2 }).allTextContents();
    expect(headings.indexOf('Video')).toBeGreaterThan(headings.indexOf('Preparación'));

    // Not a YouTube link: said in the field.
    await videoField(page).fill('https://vimeo.com/123456');
    await videoField(page).blur();
    await expect(
      page.getByText('Pega un enlace de un video de YouTube (youtube.com o youtu.be).').first(),
    ).toBeVisible();

    // A short link is recognised and shown in its full form.
    await videoField(page).fill(`youtu.be/${ID}?si=compartido`);
    await videoField(page).blur();
    await expect(videoField(page)).toHaveValue(WATCH);
    const uid = await saveRecipe(page, name);
    await expectSynced(page);
    expect((await serverRecipes(user)).find((recipe) => recipe.uid === uid)?.videoUrl).toBe(WATCH);

    // The detail: scroll to the button, open, the player allows fullscreen.
    const open = page.getByRole('button', { name: 'Ver video' });
    await open.scrollIntoViewIfNeeded();
    const scrolled = await page.evaluate(() => window.scrollY);
    await open.click();
    const dialog = page.getByRole('dialog', { name: `Video de ${name}` });
    await expect(dialog).toBeVisible();
    const player = dialog.locator('iframe');
    await expect(player).toHaveAttribute('title', `Video de ${name} en YouTube`);
    await expect(player).toHaveAttribute(
      'src',
      `https://www.youtube-nocookie.com/embed/${ID}?autoplay=1&rel=0&playsinline=1`,
    );
    await expect(player).toHaveAttribute('allow', /\bfullscreen\b/);
    await expect(player).toHaveAttribute('allowfullscreen', '');
    await expect(
      dialog.getByRole('link', { name: /^Abrir en YouTube\s*, se abre en otra pestaña$/ }),
    ).toHaveAttribute('href', WATCH);

    // Escape closes it: the player is gone (the video stops), focus and scroll are back.
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(page.locator('iframe')).toHaveCount(0);
    await expect(open).toBeFocused();
    expect(Math.abs((await page.evaluate(() => window.scrollY)) - scrolled)).toBeLessThan(2);

    // The close button does the same.
    await open.click();
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Cerrar' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.locator('iframe')).toHaveCount(0);
    await expect(open).toBeFocused();

    // Without connection the dialog explains instead of showing an empty player.
    await context.setOffline(true);
    await open.click();
    await expect(dialog).toBeVisible();
    await expect(
      dialog.getByText('El video necesita internet. Conéctate y vuelve a intentarlo.'),
    ).toBeVisible();
    await expect(dialog.locator('iframe')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await context.setOffline(false);

    // Removing the link on edit removes the button.
    await page.getByRole('link', { name: /Editar/ }).click();
    await expect(h1(page, 'Editar receta')).toBeVisible();
    await expect(videoField(page)).toHaveValue(WATCH);
    await page.getByRole('button', { name: 'Quitar video' }).click();
    await expect(videoField(page)).toHaveValue('');
    await page.getByRole('button', { name: 'Guardar receta' }).click();
    await expect(h1(page, name)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Ver video' })).toHaveCount(0);
    await expectSynced(page);
    expect((await serverRecipes(user)).find((recipe) => recipe.uid === uid)?.videoUrl).toBeNull();
  });
});
