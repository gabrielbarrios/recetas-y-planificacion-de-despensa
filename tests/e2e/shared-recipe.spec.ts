/**
 * A recipe shared by link (TASKS P.3): the owner shares a PRIVATE recipe, a
 * visitor without an account sees it without stores, signs in to save a copy,
 * and the owner can take the link back while the copy stays.
 * Functional: runs on the desktop project only.
 */
import type { Page } from '@playwright/test';
import { unique } from '../support/ids';
import {
  apiCreateStore,
  apiUser,
  expect,
  expectInApp,
  fillLogin,
  h1,
  signIn,
  test,
} from './support/app';
import { apiCreateRecipe, expectSynced, ingredientUid, unitUid } from './support/recipes';

const searchBox = (page: Page) => page.getByRole('searchbox', { name: /Buscar por nombre/ });

test.describe('shared recipe', () => {
  test('a private recipe shared by link is seen without an account and copied after signing in', async ({
    page,
    context,
  }) => {
    const owner = await apiUser('recautor');
    const reader = await apiUser('reclector');
    const id = unique();
    const name = `Mole secreto ${id}`;
    const storeName = `Tianguis ${id}`;
    const storeUid = await apiCreateStore(owner, storeName);
    const recipe = await apiCreateRecipe(owner, {
      name,
      visibility: 'private',
      ingredients: [
        {
          ingredientUid: ingredientUid('Jitomate'),
          quantity: { num: 3, den: 1, text: '3' },
          unitUid: unitUid('Pieza'),
          storeUid,
        },
      ],
    });

    // The owner shares it from the detail.
    await signIn(page, owner);
    await expectInApp(page);
    await page.goto(`/recetas/ver/?id=${recipe.uid}`);
    await expect(h1(page, name)).toBeVisible({ timeout: 20_000 });
    await expectSynced(page);
    await page.getByRole('button', { name: 'Compartir receta', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Compartir receta' });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText('Esta receta es privada');
    await dialog.getByRole('button', { name: 'Crear enlace' }).click();
    const field = dialog.getByRole('textbox', { name: 'Enlace de la receta' });
    await expect(field).toHaveValue(/\/receta-compartida\/\?t=[A-Za-z0-9_-]{43}$/);
    const link = new URL(await field.inputValue());
    const whatsapp = dialog.getByRole('link', { name: /^Compartir por WhatsApp/ });
    expect(decodeURIComponent((await whatsapp.getAttribute('href'))!)).toContain(link.href);
    await page.keyboard.press('Escape');
    await expect(page.getByText('Compartida por enlace')).toBeVisible();

    // A visitor without an account, in a clean profile.
    const visitorContext = await context.browser()!.newContext();
    const visitor = await visitorContext.newPage();
    try {
      await visitor.goto(link.pathname + link.search);
      await expect(h1(visitor, name)).toBeVisible({ timeout: 20_000 });
      await expect(visitor.getByText(`Receta de @${owner.username}`)).toBeVisible();
      // The owner's stores never reach the visitor.
      await expect(visitor.getByText(storeName)).toHaveCount(0);
      await expect(visitor.getByRole('navigation', { name: 'Principal' })).toHaveCount(0);

      // Saving needs an account: sign in and come back to the same recipe.
      await visitor.getByRole('button', { name: 'Guardar en mis recetas' }).click();
      await expect(h1(visitor, 'Inicia sesión')).toBeVisible();
      await expect(visitor).toHaveURL(/next=%2Freceta-compartida%2F/);
      await expect(visitor.getByText(/Para guardar esta receta en tus recetas/)).toBeVisible();
      await fillLogin(visitor, reader.username, reader.password);
      await visitor.getByRole('button', { name: 'Iniciar sesión' }).click();
      await expect(h1(visitor, name)).toBeVisible({ timeout: 20_000 });
      await expect(visitor).toHaveURL(new RegExp(`/receta-compartida/\\?t=`));

      await visitor.getByRole('button', { name: 'Guardar en mis recetas' }).click();
      await expect(visitor.getByText('Guardaste una copia en tus recetas').first()).toBeVisible();
      const myCopy = visitor.getByRole('link', { name: 'Ver mi copia' });
      await expect(myCopy).toBeFocused();
      await myCopy.click();
      await expect(h1(visitor, name)).toBeVisible();
      await expect(visitor.getByText(`Receta de @${owner.username}`)).toBeVisible();
      await expect(visitor.getByText(storeName)).toHaveCount(0);
      const copyUrl = visitor.url();

      // Private stays private: Buscar does not offer it.
      await visitor.goto('/buscar/');
      await expect(h1(visitor, 'Buscar')).toBeVisible();
      await searchBox(visitor).fill(id);
      await expect(visitor.getByText('No hay recetas con esos filtros')).toBeVisible();

      // The owner stops sharing: the link dies, the copy stays.
      await page.getByRole('button', { name: 'Compartir receta', exact: true }).click();
      await dialog.getByRole('button', { name: 'Dejar de compartir' }).click();
      const confirm = page.getByRole('alertdialog', {
        name: new RegExp(`¿Dejar de compartir «${name}»`),
      });
      await confirm.getByRole('button', { name: 'Dejar de compartir' }).click();
      await expect(page.getByText('Dejaste de compartir la receta').first()).toBeVisible();

      await visitor.goto(link.pathname + link.search);
      await expect(h1(visitor, 'Este enlace ya no está disponible')).toBeVisible({
        timeout: 20_000,
      });
      await visitor.goto(copyUrl);
      await expect(h1(visitor, name)).toBeVisible({ timeout: 20_000 });
    } finally {
      await visitorContext.close();
    }
  });
});
