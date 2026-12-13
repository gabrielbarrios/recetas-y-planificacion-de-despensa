/**
 * Phase 6 main flows against the real backend (TASKS 6.10): two devices
 * changing the same record (this browser, and another device played by the
 * API), each kind of conflict with one of its resolutions, and signing out
 * with changes still to send. Nothing is lost and nothing is duplicated.
 * Functional: runs on the desktop project only.
 */
import { unique } from '../support/ids';
import {
  apiCreateStore,
  apiUser,
  expect,
  expectInApp,
  h1,
  signIn,
  test,
  waitForServiceWorker,
} from './support/app';
import {
  apiCreateRecipe,
  apiDelete,
  apiPut,
  card,
  expectSynced,
  nameField,
  saveButton,
  serverChanges,
  serverRecipes,
} from './support/recipes';
import { conflict, expectConflicts, openConflicts, renameStore } from './support/sync';

const liveStores = async (user: Parameters<typeof serverChanges>[0]) =>
  (await serverChanges(user))
    .filter((change) => change.entity === 'store' && change.record)
    .map((change) => change.record?.name);

test.describe('conflicts between two devices', () => {
  test('a store renamed on both: nothing is overwritten until "Conservar la mía"', async ({
    page,
    context,
  }) => {
    const user = await apiUser('conflicto');
    const id = unique();
    const uid = await apiCreateStore(user, `Original ${id}`);
    await signIn(page, user);
    await expectInApp(page);
    await waitForServiceWorker(page);
    await expectSynced(page);

    await context.setOffline(true);
    await renameStore(page, `Original ${id}`, `Mía ${id}`);
    // Meanwhile, the other device renames it too.
    await apiPut(user, 'stores', { name: `Del otro ${id}` }, { uid, baseVersion: 1 });
    await context.setOffline(false);

    await expectConflicts(page, 1);
    // The server still has the other device's name, and this one still shows mine.
    expect(await liveStores(user)).toEqual([`Del otro ${id}`]);
    await expect(page.getByRole('list', { name: 'Tiendas' })).toContainText(`Mía ${id}`);

    await page.getByRole('link', { name: 'Revisar conflictos' }).first().click();
    await expect(h1(page, 'Conflictos de sincronización')).toBeVisible();
    const item = conflict(page, `Tienda «Mía ${id}»`);
    await expect(
      item.getByRole('region', { name: 'Tu versión, en este dispositivo' }),
    ).toContainText(`Mía ${id}`);
    await expect(item.getByRole('region', { name: 'Versión del otro dispositivo' })).toContainText(
      `Del otro ${id}`,
    );
    await item.getByRole('button', { name: 'Conservar la mía' }).click();
    await expect(
      page.getByText('Se conservó tu versión. Se enviará al sincronizar.'),
    ).toBeVisible();
    await expect(
      page.getByRole('heading', { level: 2, name: 'No hay conflictos por resolver' }),
    ).toBeVisible();
    await expectSynced(page);
    expect(await liveStores(user)).toEqual([`Mía ${id}`]);
  });

  test('a recipe edited here and deleted there is restored with my changes', async ({
    page,
    context,
  }) => {
    const user = await apiUser('restaura');
    const id = unique();
    const recipe = await apiCreateRecipe(user, { name: `Original ${id}` });
    await signIn(page, user);
    await expectInApp(page);
    await waitForServiceWorker(page);
    await page.goto('/recetas/');
    await expectInApp(page, 'Recetas');
    await context.setOffline(true);

    await card(page, `Original ${id}`).click();
    await page.getByRole('link', { name: 'Editar' }).click();
    await expect(h1(page, 'Editar receta')).toBeVisible();
    await nameField(page).fill(`Editada aquí ${id}`);
    await saveButton(page).click();
    await expect(h1(page, `Editada aquí ${id}`)).toBeVisible();
    await apiDelete(user, 'recipes', recipe.uid, 1);
    await context.setOffline(false);

    await expectConflicts(page, 1);
    await openConflicts(page);
    const item = conflict(page, `Receta «Editada aquí ${id}»`);
    await item.getByRole('button', { name: 'Restaurar con mis cambios' }).click();
    await expect(
      page.getByText('Se restauró con tus cambios. Se enviará al sincronizar.'),
    ).toBeVisible();
    await expectSynced(page);

    // One live recipe, with my name; the deleted one stays deleted.
    expect((await serverRecipes(user)).map((entry) => entry.name)).toEqual([`Editada aquí ${id}`]);
    await page.goto('/recetas/');
    await expectInApp(page, 'Recetas');
    await expect(card(page, `Editada aquí ${id}`)).toHaveCount(1);
  });

  test('a recipe deleted here and edited there can be kept, in both versions when edited on both', async ({
    page,
    context,
  }) => {
    const user = await apiUser('conserva');
    const id = unique();
    const removed = await apiCreateRecipe(user, { name: `Para borrar ${id}` });
    const both = await apiCreateRecipe(user, { name: `Para ambas ${id}` });
    await signIn(page, user);
    await expectInApp(page);
    await waitForServiceWorker(page);
    await page.goto('/recetas/');
    await expectInApp(page, 'Recetas');
    await context.setOffline(true);

    await card(page, `Para borrar ${id}`).click();
    await page.getByRole('button', { name: 'Eliminar' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Eliminar receta' }).click();
    await expect(page).toHaveURL(/\/recetas\/$/);

    await card(page, `Para ambas ${id}`).click();
    await page.getByRole('link', { name: 'Editar' }).click();
    await expect(h1(page, 'Editar receta')).toBeVisible();
    await nameField(page).fill(`Mi versión ${id}`);
    await saveButton(page).click();
    await expect(h1(page, `Mi versión ${id}`)).toBeVisible();

    await apiCreateRecipe(
      user,
      { name: `Editada allá ${id}` },
      { uid: removed.uid, baseVersion: 1 },
    );
    await apiCreateRecipe(user, { name: `Su versión ${id}` }, { uid: both.uid, baseVersion: 1 });
    await context.setOffline(false);

    await expectConflicts(page, 2);
    await openConflicts(page);
    await page.getByRole('button', { name: 'Conservar', exact: true }).click();
    await expectConflicts(page, 1);
    await conflict(page, `Receta «Mi versión ${id}»`)
      .getByRole('button', { name: 'Conservar ambas' })
      .click();
    await expect(
      page.getByText('Se conservaron las dos. La tuya quedó como una receta nueva.'),
    ).toBeVisible();
    await expectSynced(page);

    expect((await serverRecipes(user)).map((entry) => entry.name).sort()).toEqual([
      `Editada allá ${id}`,
      `Mi versión ${id} (copia)`,
      `Su versión ${id}`,
    ]);
    await page.goto('/recetas/');
    await expectInApp(page, 'Recetas');
    await expect(card(page, `Editada allá ${id}`)).toHaveCount(1);
  });
});

test.describe('signing out with changes still to send', () => {
  test('"Sincronizar primero" sends them before leaving', async ({ page, context }) => {
    const user = await apiUser('salir');
    const id = unique();
    await apiCreateStore(user, `Antes ${id}`);
    await signIn(page, user);
    await expectInApp(page);
    await waitForServiceWorker(page);
    await expectSynced(page);

    await context.setOffline(true);
    await renameStore(page, `Antes ${id}`, `Después ${id}`);
    await page.getByRole('button', { name: 'Cerrar sesión' }).click();
    const dialog = page.getByRole('alertdialog', {
      name: '¿Cerrar sesión con 1 cambio sin sincronizar?',
    });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Cerrar sesión y descartar' })).toBeVisible();
    expect(await liveStores(user)).toEqual([`Antes ${id}`]);

    await context.setOffline(false);
    await dialog.getByRole('button', { name: 'Sincronizar primero' }).click();
    await expect(
      page.getByText('Tus cambios ya se enviaron. Puedes cerrar sesión sin perder nada.'),
    ).toBeVisible({ timeout: 20_000 });
    expect(await liveStores(user)).toEqual([`Después ${id}`]);
  });
});
