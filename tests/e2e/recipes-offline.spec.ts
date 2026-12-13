import { unique } from '../support/ids';
import {
  apiUser,
  expect,
  expectInApp,
  h1,
  localRows,
  signIn,
  signedIn,
  syncIndicator,
  test,
  waitForServiceWorker,
} from './support/app';
import {
  apiCreateRecipe,
  apiDelete,
  card,
  expectImageLoaded,
  expectServerRecipe,
  expectSynced,
  fillMinimalRecipe,
  fillRow,
  fixturePath,
  nameField,
  saveButton,
  saveRecipe,
  serverChanges,
  serverRecipes,
  setLocalMeta,
} from './support/recipes';

test.describe('recipes offline', () => {
  test('a recipe created offline, with a new ingredient and a photo, is sent after reconnecting', async ({
    page,
    context,
  }) => {
    const user = await signedIn(page, 'offrec');
    await waitForServiceWorker(page);
    await page.goto('/recetas/');
    await expectInApp(page, 'Recetas');
    await expectSynced(page);

    await context.setOffline(true);
    await expect(syncIndicator(page)).toHaveAccessibleName('Sincronización: Sin conexión');
    await page.getByRole('link', { name: 'Nueva receta' }).click();
    await expect(h1(page, 'Nueva receta')).toBeVisible();

    const id = unique();
    const name = `Caldo sin red ${id}`;
    const custom = `Xoconostle ${id}`;
    await fillMinimalRecipe(page, name);
    await page.getByRole('button', { name: 'Agregar ingrediente' }).click();
    await fillRow(page, 2, {
      quantity: '1/2',
      unit: 'Taza',
      ingredient: custom,
      isNewIngredient: true,
    });
    await page.locator('input[type="file"]').first().setInputFiles(fixturePath('photo.webp'));
    await expectImageLoaded(page.getByRole('img', { name }));

    const uid = await saveRecipe(page, name);
    await expect(
      page.getByText('Receta guardada en este dispositivo. Se enviará al reconectar.'),
    ).toBeVisible();
    await expect(page.getByText('Pendiente de sincronizar', { exact: true })).toBeVisible();
    await expectImageLoaded(page.getByRole('img', { name }));
    expect(await serverRecipes(user)).toEqual([]);

    // Still there after an offline reload, and listed as pending.
    await page.reload();
    await expect(h1(page, name)).toBeVisible();
    await page.goto('/recetas/');
    await expect(card(page, new RegExp(`${name}\\s*, pendiente de sincronizar`))).toBeVisible();

    await context.setOffline(false);
    await expectSynced(page);
    await expect(card(page, name)).toBeVisible();
    await expect(card(page, /pendiente de sincronizar/)).toHaveCount(0);

    await expect
      .poll(async () => (await expectServerRecipe(user, name)).image !== null, { timeout: 20_000 })
      .toBe(true);
    const saved = await expectServerRecipe(user, name);
    expect(saved.uid).toBe(uid);
    expect(saved.ingredients).toMatchObject([
      { ingredientName: 'Jitomate', quantity: { num: 2, den: 1 } },
      { ingredientName: custom, unitName: 'Taza', quantity: { num: 1, den: 2, text: '1/2' } },
    ]);
    expect(saved.image).toMatchObject({ width: 800, height: 600 });
    const entities = (await serverChanges(user)).map((change) => change.entity).sort();
    expect(entities).toEqual(['ingredient', 'recipe']);
  });

  test('editing and deleting offline are sent after reconnecting', async ({ page, context }) => {
    const user = await apiUser('offedit');
    const id = unique();
    const edited = await apiCreateRecipe(user, { name: `Para editar ${id}` });
    const removed = await apiCreateRecipe(user, { name: `Para borrar ${id}` });
    await signIn(page, user);
    await expectInApp(page);
    await waitForServiceWorker(page);
    await page.goto('/recetas/');
    await expectInApp(page, 'Recetas');
    await context.setOffline(true);

    await card(page, `Para editar ${id}`).click();
    await page.getByRole('link', { name: 'Editar' }).click();
    await expect(h1(page, 'Editar receta')).toBeVisible();
    await nameField(page).fill(`Editada sin red ${id}`);
    await saveButton(page).click();
    await expect(h1(page, `Editada sin red ${id}`)).toBeVisible();

    await page.getByRole('link', { name: 'Recetas', exact: true }).first().click();
    await card(page, `Para borrar ${id}`).click();
    await page.getByRole('button', { name: 'Eliminar' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Eliminar receta' }).click();
    await expect(page).toHaveURL(/\/recetas\/$/);
    await expect(card(page, `Para borrar ${id}`)).toHaveCount(0);

    await context.setOffline(false);
    await expectSynced(page);
    await expect
      .poll(
        async () => {
          const changes = await serverChanges(user);
          return [
            changes.find((change) => change.uid === edited.uid)?.record?.name,
            changes.find((change) => change.uid === removed.uid)?.deletedAt != null,
          ];
        },
        { timeout: 20_000 },
      )
      .toEqual([`Editada sin red ${id}`, true]);
  });
});

test.describe('full resync', () => {
  test('410 CURSOR_EXPIRED: a device whose cursor is ahead of the server downloads everything again', async ({
    page,
    context,
  }) => {
    const user = await apiUser('resync');
    const id = unique();
    const gone = await apiCreateRecipe(user, { name: `Ya no existe ${id}` });
    await signIn(page, user);
    await expectInApp(page);
    await page.goto('/recetas/');
    await expectInApp(page, 'Recetas');
    await expect(card(page, `Ya no existe ${id}`)).toBeVisible();
    await expectSynced(page);

    // As after a server restore: the device believes it is far ahead, and the
    // server has changes it would never ask for with that cursor.
    await context.setOffline(true);
    await apiDelete(user, 'recipes', gone.uid, 1);
    await apiCreateRecipe(user, { name: `Llegó después ${id}` });
    await setLocalMeta(page, `despensa-${user.id}`, 'sync.cursor', 999_999);
    await context.setOffline(false);

    await expect(card(page, `Llegó después ${id}`)).toBeVisible({ timeout: 20_000 });
    await expect(card(page, `Ya no existe ${id}`)).toHaveCount(0);
    await expectSynced(page);
    const meta = await localRows(page, `despensa-${user.id}`, 'meta');
    expect(meta.find((entry) => entry.key === 'sync.cursor')?.value).toBe(3);
  });
});

test.describe('unsaved changes guard', () => {
  test('leaving a form with changes asks first; a pristine form leaves at once', async ({
    page,
  }) => {
    await signedIn(page, 'guard');
    await page.goto('/recetas/');
    await expectInApp(page, 'Recetas');
    await page.getByRole('link', { name: 'Nueva receta' }).click();
    await expect(h1(page, 'Nueva receta')).toBeVisible();

    // Nothing typed: Cancelar leaves without asking.
    await page.getByRole('button', { name: 'Cancelar' }).click();
    await expect(h1(page, 'Recetas')).toBeVisible();

    await page.getByRole('link', { name: 'Nueva receta' }).click();
    await nameField(page).fill('A medias');
    await page.getByRole('button', { name: 'Cancelar' }).click();
    const dialog = page
      .getByRole('dialog', { name: '¿Salir sin guardar?' })
      .or(page.getByRole('alertdialog', { name: '¿Salir sin guardar?' }));
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText('Perderás los cambios de esta receta.');
    await dialog.getByRole('button', { name: 'Seguir editando' }).click();
    await expect(dialog).toBeHidden();
    await expect(nameField(page)).toHaveValue('A medias');

    // The browser back button is guarded too.
    await page.goBack();
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Seguir editando' }).click();
    await expect(h1(page, 'Nueva receta')).toBeVisible();
    await expect(nameField(page)).toHaveValue('A medias');

    // So is the back link of the header.
    await page
      .getByRole('link', { name: /Recetas/ })
      .first()
      .click();
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Salir sin guardar' }).click();
    await expect(h1(page, 'Recetas')).toBeVisible();
    await expect(page.getByText('Tu recetario está vacío')).toBeVisible();
  });

  test('the main navigation is guarded and nothing is saved when leaving', async ({ page }) => {
    const user = await signedIn(page, 'guard2');
    await page.goto('/recetas/nueva/');
    await expect(h1(page, 'Nueva receta')).toBeVisible();
    await fillMinimalRecipe(page, 'No la guardes');

    await page
      .getByRole('navigation', { name: 'Principal' })
      .getByRole('link', { name: 'Cuenta' })
      .click();
    const dialog = page
      .getByRole('dialog', { name: '¿Salir sin guardar?' })
      .or(page.getByRole('alertdialog', { name: '¿Salir sin guardar?' }));
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Salir sin guardar' }).click();
    await expect(h1(page, 'Cuenta')).toBeVisible();
    expect(await serverRecipes(user)).toEqual([]);
    await page.goto('/recetas/');
    await expect(page.getByText('Tu recetario está vacío')).toBeVisible();
  });

  test('editing: the guard also covers a photo change alone', async ({ page }) => {
    const user = await apiUser('guard3');
    const created = await apiCreateRecipe(user, { name: 'Con guardia' });
    await signIn(page, user);
    await expectInApp(page);
    await page.goto(`/recetas/editar/?id=${created.uid}`);
    await expect(h1(page, 'Editar receta')).toBeVisible();
    await page.locator('input[type="file"]').first().setInputFiles(fixturePath('photo.jpg'));
    await expectImageLoaded(page.getByRole('img', { name: 'Con guardia' }));
    await page.getByRole('button', { name: 'Cancelar' }).click();
    const dialog = page
      .getByRole('dialog', { name: '¿Salir sin guardar?' })
      .or(page.getByRole('alertdialog', { name: '¿Salir sin guardar?' }));
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Salir sin guardar' }).click();
    await expect(h1(page, 'Con guardia')).toBeVisible();
    await expect(page.getByRole('img', { name: 'Con guardia' })).toHaveCount(0);
  });
});

test.describe('recipes of another account', () => {
  test('a second user never sees the private recipe of the first one', async ({ page }) => {
    const ana = await apiUser('ana');
    const beto = await apiUser('beto');
    const secret = await apiCreateRecipe(ana, { name: 'Receta secreta de Ana' });
    const shared = await apiCreateRecipe(ana, {
      name: 'Receta pública de Ana',
      visibility: 'public',
    });

    await signIn(page, beto);
    await expectInApp(page);
    await page.goto('/recetas/');
    await expectInApp(page, 'Recetas');
    await expect(page.getByText('Tu recetario está vacío')).toBeVisible();
    await expect(page.getByText('de Ana')).toHaveCount(0);

    for (const path of [
      `/recetas/ver/?id=${secret.uid}`,
      `/recetas/editar/?id=${secret.uid}`,
      `/recetas/editar/?id=${shared.uid}`,
    ]) {
      await page.goto(path);
      await expect(page.getByText('Esta receta ya no está disponible')).toBeVisible();
      await expect(page.getByText('de Ana')).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Guardar receta' })).toHaveCount(0);
    }
    // Nothing of Ana reached this device.
    const local = await page.evaluate(async () => {
      const names = (await indexedDB.databases()).map((db) => db.name ?? '');
      return names.join(',');
    });
    expect(local).toBe(`despensa-${beto.id}`);
    expect(await serverRecipes(beto)).toEqual([]);
  });

  test('the same browser profile: the next account does not inherit recipes', async ({ page }) => {
    const ana = await apiUser('ana3');
    const beto = await apiUser('beto3');
    await apiCreateRecipe(ana, { name: 'Mole de Ana' });
    await signIn(page, ana);
    await expectInApp(page);
    await page.goto('/recetas/');
    await expect(card(page, 'Mole de Ana')).toBeVisible();

    await page
      .getByRole('navigation', { name: 'Principal' })
      .getByRole('link', { name: 'Cuenta' })
      .click();
    await page.getByRole('button', { name: 'Cerrar sesión' }).click();
    await page
      .getByRole('alertdialog', { name: '¿Cerrar sesión?' })
      .getByRole('button', { name: 'Cerrar sesión' })
      .click();
    await expect(h1(page, 'Inicia sesión')).toBeVisible();

    await signIn(page, beto);
    await expectInApp(page);
    await page.goto('/recetas/');
    await expectInApp(page, 'Recetas');
    await expect(page.getByText('Tu recetario está vacío')).toBeVisible();
    await expect(page.getByText('Mole de Ana')).toHaveCount(0);
  });
});
