/**
 * Accessibility of the Phase 6 screens (TASKS 6.10): axe on the conflicts
 * screen in its states, on Cuenta with a conflict and on the sign-out
 * warning; resolving by keyboard; and 375 px.
 * Runs on the desktop and mobile projects.
 */
import { unique } from '../support/ids';
import {
  apiCreateStore,
  apiUser,
  expect,
  expectInApp,
  expectNoAxeViolations,
  signIn,
  test,
  waitForServiceWorker,
} from './support/app';
import { apiPut, expectNoHorizontalOverflow, expectSynced } from './support/recipes';
import { conflict, expectConflicts, openConflicts, renameStore } from './support/sync';

test.describe('axe and keyboard: conflicts and sync', () => {
  test('conflicts, Cuenta and the sign-out warning have no violations', async ({
    page,
    context,
  }) => {
    test.setTimeout(120_000);
    const user = await apiUser('axesync');
    const id = unique();
    const uid = await apiCreateStore(user, `Original ${id}`);
    await signIn(page, user);
    await expectInApp(page);
    await waitForServiceWorker(page);
    await expectSynced(page);

    await context.setOffline(true);
    await renameStore(page, `Original ${id}`, `Mía ${id}`);
    await page.getByRole('button', { name: 'Cerrar sesión' }).click();
    const leaving = page.getByRole('alertdialog', {
      name: '¿Cerrar sesión con 1 cambio sin sincronizar?',
    });
    await expect(leaving).toBeVisible();
    await expect(leaving.getByRole('button', { name: 'Cancelar' })).toBeFocused();
    await expectNoAxeViolations(page, 'sign-out with pending changes');
    await page.keyboard.press('Escape');
    await expect(leaving).toBeHidden();

    await apiPut(user, 'stores', { name: `Del otro ${id}` }, { uid, baseVersion: 1 });
    await context.setOffline(false);
    await expectConflicts(page, 1);
    await expectNoAxeViolations(page, 'account with a conflict');
    await page.setViewportSize({ width: 375, height: 800 });
    await expectNoHorizontalOverflow(page, 'account with a conflict');

    await openConflicts(page);
    const item = conflict(page, `Tienda «Mía ${id}»`);
    await expect(item).toBeVisible();
    await expectNoAxeViolations(page, 'conflicts, one to resolve');
    await expectNoHorizontalOverflow(page, 'conflicts, one to resolve');

    // Keyboard only: the destructive choice asks first and can be cancelled.
    await item.getByRole('button', { name: 'Conservar la del otro dispositivo' }).focus();
    await page.keyboard.press('Enter');
    const confirm = page.getByRole('alertdialog', {
      name: `¿Descartar tu versión de «Mía ${id}»?`,
    });
    await expect(confirm).toBeVisible();
    await expectNoAxeViolations(page, 'conflicts, confirmation');
    await confirm.getByRole('button', { name: 'Descartar mi versión' }).focus();
    await page.keyboard.press('Enter');
    await expect(page.getByText('Se conservó la versión del otro dispositivo')).toBeVisible();
    await expect(
      page.getByRole('heading', { level: 2, name: 'No hay conflictos por resolver' }),
    ).toBeVisible();
    await expectNoAxeViolations(page, 'conflicts, none');
    await expectSynced(page);
  });
});
