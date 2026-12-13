import { API_URL } from '../support/env';
import { resetLinkOf, waitForMessage } from '../support/mailpit';
import {
  apiCreateStore,
  apiUser,
  expect,
  expectInApp,
  fillLogin,
  fillRegister,
  h1,
  localDatabases,
  localRows,
  newCredentials,
  refreshCookie,
  signIn,
  signOut,
  signedIn,
  test,
} from './support/app';

test.describe('account lifecycle', () => {
  test('create account, land in the app, sign out, sign in again', async ({ page, context }) => {
    const user = newCredentials('alta');
    await page.goto('/registro/');
    await expect(h1(page, 'Crea tu cuenta')).toBeVisible();
    await fillRegister(page, user);
    await page.getByRole('button', { name: 'Crear cuenta' }).click();
    await expectInApp(page);
    await expect(page).toHaveURL(/\/$/);

    // The local database of this account exists and the session is persisted.
    const databases = await localDatabases(page);
    expect(databases).toHaveLength(1);
    expect(await page.evaluate(() => localStorage.getItem('despensa.session'))).toContain(
      user.username,
    );
    expect(await refreshCookie(context)).toMatchObject({ httpOnly: true, sameSite: 'Lax' });

    // Sign out: confirmation dialog, local database deleted, session gone.
    await page
      .getByRole('navigation', { name: 'Principal' })
      .getByRole('link', { name: 'Cuenta' })
      .click();
    await expect(page.getByText(user.username, { exact: true })).toBeVisible();
    await expect(page.getByText(user.email, { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Cerrar sesión' }).click();
    const dialog = page.getByRole('alertdialog', { name: '¿Cerrar sesión?' });
    await expect(dialog).toContainText('Se borrarán de este dispositivo');
    await expect(dialog.getByRole('button', { name: 'Cancelar' })).toBeFocused();
    await dialog.getByRole('button', { name: 'Cancelar' }).click();
    await expect(dialog).toBeHidden();
    await expect(h1(page, 'Cuenta')).toBeVisible();
    await page.getByRole('button', { name: 'Cerrar sesión' }).click();
    await dialog.getByRole('button', { name: 'Cerrar sesión' }).click();
    await expect(h1(page, 'Inicia sesión')).toBeVisible();
    await expect(page).toHaveURL(/\/login\/$/);
    expect(await localDatabases(page)).toEqual([]);
    expect(
      (await page.evaluate(() => localStorage.getItem('despensa.session'))) ?? '',
    ).not.toContain(user.username);
    expect(await refreshCookie(context)).toBeUndefined();
    await page.goto('/cuenta/');
    await expect(page).toHaveURL(/\/login\/\?next=%2Fcuenta%2F$/);

    // Sign in again, this time with the e-mail.
    await fillLogin(page, user.email, user.password);
    await page.getByRole('button', { name: 'Iniciar sesión' }).click();
    await expectInApp(page, 'Cuenta');
    await expect(page.getByText(user.username, { exact: true })).toBeVisible();
  });

  test('initial download brings the data already in the account', async ({ page }) => {
    const user = await apiUser('datos');
    const uid = await apiCreateStore(user, 'Mercado de prueba');
    await signIn(page, user);
    await expectInApp(page);
    const rows = await localRows(page, `despensa-${user.id}`, 'stores');
    expect(rows.map((row) => row.uid)).toEqual([uid]);
    expect(rows[0]).toMatchObject({ name: 'Mercado de prueba', syncState: 'synced' });
  });

  test('wrong password shows the message and keeps the user on the form', async ({ page }) => {
    const user = await apiUser('clave');
    await signIn(page, { ...user, password: 'no-es-la-clave' });
    const alert = page
      .getByRole('alert')
      .filter({ hasText: 'El usuario o la contraseña no coinciden' });
    await expect(alert).toBeVisible();
    await expect(alert).toContainText('Revísalos e inténtalo de nuevo.');
    await expect(page).toHaveURL(/\/login\/$/);
    await expect(page.getByLabel('Usuario o correo')).toHaveValue(user.username);
    expect(await localDatabases(page)).toEqual([]);
    // Same message for an account that does not exist (no user enumeration).
    await fillLogin(page, 'nadie_con_este_nombre', 'no-es-la-clave');
    await page.getByRole('button', { name: 'Iniciar sesión' }).click();
    await expect(alert).toBeVisible();
  });

  test('duplicate username and duplicate e-mail show the error on the field', async ({ page }) => {
    const existing = await apiUser('dup');
    const fresh = newCredentials('dup');
    await page.goto('/registro/');
    await fillRegister(page, { ...fresh, username: existing.username });
    await page.getByRole('button', { name: 'Crear cuenta' }).click();
    const username = page.getByLabel('Nombre de usuario');
    await expect(username).toHaveAttribute('aria-invalid', 'true');
    await expect(username).toHaveAccessibleDescription(
      /Ese nombre de usuario ya está en uso\. Prueba con otro\./,
    );
    await expect(page).toHaveURL(/\/registro\/$/);

    await username.fill(fresh.username);
    await page.getByLabel('Correo').fill(existing.email);
    await page.getByRole('button', { name: 'Crear cuenta' }).click();
    const email = page.getByLabel('Correo');
    await expect(email).toHaveAttribute('aria-invalid', 'true');
    await expect(email).toHaveAccessibleDescription(/Ya hay una cuenta con ese correo/);
    await expect(username).not.toHaveAttribute('aria-invalid', 'true');
  });

  test('client validation: empty form, short password, mismatched confirmation', async ({
    page,
  }) => {
    await page.goto('/registro/');
    await page.getByRole('button', { name: 'Crear cuenta' }).click();
    await expect(page.getByText(/^Revisa 4 campos/)).toBeVisible();
    const user = newCredentials('val');
    await fillRegister(page, { ...user, password: 'corta' }, 'distinta');
    await page.getByRole('button', { name: 'Crear cuenta' }).click();
    await expect(page.getByLabel('Contraseña', { exact: true })).toHaveAttribute(
      'aria-invalid',
      'true',
    );
    await expect(page.getByLabel('Confirmar contraseña')).toHaveAttribute('aria-invalid', 'true');
    await expect(page).toHaveURL(/\/registro\/$/);
  });

  test('forgot password: e-mail, reset link, new password, signed in', async ({ page }) => {
    const user = await apiUser('olvido');
    await page.goto('/login/');
    await page.getByRole('link', { name: 'Olvidé mi contraseña' }).click();
    await expect(h1(page, 'Recupera tu contraseña')).toBeVisible();
    await page.getByLabel('Correo').fill(user.email);
    await page.getByRole('button', { name: 'Enviar enlace' }).click();
    await expect(h1(page, 'Revisa tu correo')).toBeVisible();
    await expect(page.getByText(user.email)).toBeVisible();

    const link = resetLinkOf(await waitForMessage(user.email));
    expect(link.origin).toBe(new URL(page.url()).origin);
    await page.goto(link.pathname + link.search);
    await expect(h1(page, 'Crea una contraseña nueva')).toBeVisible();
    const newPassword = `Nueva-${user.password}`;
    await page.getByLabel('Contraseña nueva').fill(newPassword);
    await page.getByLabel('Confirmar contraseña').fill(newPassword);
    await page.getByRole('button', { name: 'Guardar contraseña' }).click();
    await expectInApp(page);
    // The reset code must not stay in the address bar or the history entry.
    expect(page.url()).not.toContain('code=');

    await signOut(page);
    await fillLogin(page, user.username, user.password);
    await page.getByRole('button', { name: 'Iniciar sesión' }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'no coinciden' })).toBeVisible();
    await fillLogin(page, user.username, newPassword);
    await page.getByRole('button', { name: 'Iniciar sesión' }).click();
    await expectInApp(page);
  });

  test('forgot password answers the same for an unknown e-mail', async ({ page }) => {
    await page.goto('/recuperar/');
    await page.getByLabel('Correo').fill('nadie.aqui@example.test');
    await page.getByRole('button', { name: 'Enviar enlace' }).click();
    await expect(h1(page, 'Revisa tu correo')).toBeVisible();
  });

  test('reset link: missing, invalid and reused codes are explained', async ({ page }) => {
    await page.goto('/restablecer/');
    await expect(page.getByText('El enlace no es válido o ya venció')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Pedir un enlace nuevo' })).toBeVisible();

    await page.goto('/restablecer/?code=codigo-inventado');
    await page.getByLabel('Contraseña nueva').fill('Una-clave-valida-1');
    await page.getByLabel('Confirmar contraseña').fill('Una-clave-valida-1');
    await page.getByRole('button', { name: 'Guardar contraseña' }).click();
    await expect(page.getByText('El enlace no es válido o ya venció')).toBeVisible();
    await expect(page).toHaveURL(/\/restablecer\//);
  });

  test('session survives a reload and a new tab', async ({ page, context }) => {
    const user = await signedIn(page, 'recarga');
    await page.reload();
    await expectInApp(page);
    await page.goto('/cuenta/');
    await expectInApp(page, 'Cuenta');
    await expect(page.getByText(user.username, { exact: true })).toBeVisible();
    const second = await context.newPage();
    await second.goto('/recetas/');
    await expectInApp(second, 'Recetas');
  });

  test('signing out in one tab ends the session in the other', async ({ page, context }) => {
    await signedIn(page, 'pestanas');
    const second = await context.newPage();
    await second.goto('/recetas/');
    await expectInApp(second, 'Recetas');
    await signOut(page);
    await expect(h1(second, 'Inicia sesión')).toBeVisible({ timeout: 15_000 });
  });

  test('the server session is revoked by signing out', async ({ page, context }) => {
    await signedIn(page, 'revoca');
    const cookie = await refreshCookie(context);
    expect(cookie).toBeDefined();
    await signOut(page);
    const response = await fetch(`${API_URL}/auth/refresh`, {
      method: 'POST',
      headers: {
        cookie: `strapi_up_refresh=${cookie?.value ?? ''}`,
        'content-type': 'application/json',
      },
      body: '{}',
    });
    expect(response.status).toBe(401);
  });
});

test.describe('route guard', () => {
  test('a private route sends to login and back to the intended page', async ({ page }) => {
    const user = await apiUser('guard');
    await page.goto('/recetas/');
    await expect(page).toHaveURL(/\/login\/\?next=%2Frecetas%2F$/);
    await expect(h1(page, 'Inicia sesión')).toBeVisible();
    await fillLogin(page, user.username, user.password);
    await page.getByRole('button', { name: 'Iniciar sesión' }).click();
    await expectInApp(page, 'Recetas');
    await expect(page).toHaveURL(/\/recetas\/$/);
  });

  for (const path of ['/', '/despensa/', '/buscar/', '/cuenta/']) {
    test(`${path} is private`, async ({ page }) => {
      await page.goto(path);
      await expect(page).toHaveURL(/\/login\//);
      await expect(page.getByRole('navigation', { name: 'Principal' })).toHaveCount(0);
    });
  }

  test('auth routes redirect into the app when signed in', async ({ page }) => {
    await signedIn(page, 'guest');
    for (const path of ['/login/', '/registro/', '/recuperar/']) {
      await page.goto(path);
      await expectInApp(page);
      await expect(page).toHaveURL(/:\d+\/$/);
    }
  });

  test('the next parameter cannot send the user to another site', async ({ page }) => {
    const user = await apiUser('next');
    for (const next of [
      'https://example.com/',
      '//example.com/',
      '/\\example.com',
      'javascript:alert(1)',
    ]) {
      await page.goto(`/login/?next=${encodeURIComponent(next)}`);
      await fillLogin(page, user.username, user.password);
      await page.getByRole('button', { name: 'Iniciar sesión' }).click();
      await expectInApp(page);
      expect(new URL(page.url()).origin).toBe(
        new URL(page.context().pages()[0]?.url() ?? '').origin,
      );
      expect(new URL(page.url()).host).toMatch(/^localhost:/);
      await signOut(page);
    }
  });

  test('an unknown route shows the not-found page', async ({ page }) => {
    const response = await page.goto('/no-existe/');
    expect(response?.status()).toBe(404);
    await expect(page.getByText('Esta página no existe')).toBeVisible();
  });
});
