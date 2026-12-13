import {
  apiUser,
  expect,
  expectInApp,
  expectNoAxeViolations,
  fillLogin,
  fillRegister,
  h1,
  newCredentials,
  signedIn,
  syncIndicator,
  test,
  waitForServiceWorker,
} from './support/app';

// axe-core, WCAG 2.0/2.1/2.2 levels A and AA; every state runs on the desktop and mobile projects.
test.describe('axe: auth screens', () => {
  test('login: pristine, validation errors, wrong credentials', async ({ page }) => {
    await page.goto('/login/');
    await expect(h1(page, 'Inicia sesión')).toBeVisible();
    await expectNoAxeViolations(page, 'login pristine');
    await page.getByRole('button', { name: 'Iniciar sesión' }).click();
    await expect(page.getByLabel('Usuario o correo')).toHaveAttribute('aria-invalid', 'true');
    await expectNoAxeViolations(page, 'login with empty fields');
    await fillLogin(page, 'nadie_existe', 'clave-incorrecta');
    await page.getByRole('button', { name: 'Iniciar sesión' }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'no coinciden' })).toBeVisible();
    await expectNoAxeViolations(page, 'login with wrong credentials');
    await page.getByRole('button', { name: 'Mostrar contraseña' }).click();
    await expectNoAxeViolations(page, 'login with the password shown');
  });

  test('sign-up: pristine, validation errors, duplicate', async ({ page }) => {
    const existing = await apiUser('axe');
    await page.goto('/registro/');
    await expect(h1(page, 'Crea tu cuenta')).toBeVisible();
    await expectNoAxeViolations(page, 'sign-up pristine');
    await page.getByRole('button', { name: 'Crear cuenta' }).click();
    await expect(page.getByText(/^Revisa 4 campos/)).toBeVisible();
    await expectNoAxeViolations(page, 'sign-up with four errors');
    await fillRegister(page, { ...newCredentials('axe'), username: existing.username });
    await page.getByRole('button', { name: 'Crear cuenta' }).click();
    await expect(page.getByLabel('Nombre de usuario')).toHaveAccessibleDescription(
      /ya está en uso/,
    );
    await expectNoAxeViolations(page, 'sign-up with a duplicate username');
  });

  test('forgot password: pristine, error, sent', async ({ page }) => {
    await page.goto('/recuperar/');
    await expect(h1(page, 'Recupera tu contraseña')).toBeVisible();
    await expectNoAxeViolations(page, 'forgot pristine');
    await page.getByRole('button', { name: 'Enviar enlace' }).click();
    await expect(page.getByLabel('Correo')).toHaveAttribute('aria-invalid', 'true');
    await expectNoAxeViolations(page, 'forgot with error');
    await page.getByLabel('Correo').fill('alguien@example.test');
    await page.getByRole('button', { name: 'Enviar enlace' }).click();
    await expect(h1(page, 'Revisa tu correo')).toBeVisible();
    await expectNoAxeViolations(page, 'forgot sent');
  });

  test('reset password: no code, pristine, errors, rejected code', async ({ page }) => {
    await page.goto('/restablecer/');
    await expect(page.getByText('El enlace no es válido o ya venció')).toBeVisible();
    await expectNoAxeViolations(page, 'reset without code');
    await page.goto('/restablecer/?code=inventado');
    await expect(page.getByLabel('Contraseña nueva')).toBeVisible();
    await expectNoAxeViolations(page, 'reset pristine');
    await page.getByRole('button', { name: 'Guardar contraseña' }).click();
    await expect(page.getByLabel('Contraseña nueva')).toHaveAttribute('aria-invalid', 'true');
    await expectNoAxeViolations(page, 'reset with errors');
    await page.getByLabel('Contraseña nueva').fill('Una-clave-valida-1');
    await page.getByLabel('Confirmar contraseña').fill('Una-clave-valida-1');
    await page.getByRole('button', { name: 'Guardar contraseña' }).click();
    await expect(page.getByText('El enlace no es válido o ya venció')).toBeVisible();
    await expectNoAxeViolations(page, 'reset with a rejected code');
  });

  test('auth screen offline and not-found page', async ({ page, context }) => {
    await page.goto('/no-existe/');
    await expect(page.getByText('Esta página no existe')).toBeVisible();
    await expectNoAxeViolations(page, 'not found');
    await page.goto('/login/');
    await waitForServiceWorker(page);
    await context.setOffline(true);
    await expect(page.getByText('Esta pantalla necesita internet.')).toBeVisible();
    await expectNoAxeViolations(page, 'login offline');
  });
});

test.describe('axe: app', () => {
  test('the five sections', async ({ page }) => {
    await signedIn(page, 'axeapp');
    for (const [path, heading] of [
      ['/', 'Home'],
      ['/recetas/', 'Recetas'],
      ['/despensa/', 'Despensa'],
      ['/buscar/', 'Buscar'],
      ['/cuenta/', 'Cuenta'],
    ] as const) {
      await page.goto(path);
      await expectInApp(page, heading);
      await expectNoAxeViolations(page, `section ${heading}`);
    }
  });

  test('sign-out dialog, sync panel, toast and offline states', async ({ page, context }) => {
    await signedIn(page, 'axedlg');
    await syncIndicator(page).click();
    await expect(page.getByRole('button', { name: 'Sincronizar ahora' })).toBeVisible();
    await expectNoAxeViolations(page, 'sync panel open');
    await page.keyboard.press('Escape');

    await page.goto('/cuenta/');
    await expectInApp(page, 'Cuenta');
    await page.getByRole('button', { name: 'Sincronizar ahora' }).click();
    await expect(page.getByText('Todo está sincronizado')).toBeVisible();
    await expectNoAxeViolations(page, 'account with toast');
    await page.getByRole('button', { name: 'Cerrar sesión' }).click();
    await expect(page.getByRole('alertdialog', { name: '¿Cerrar sesión?' })).toBeVisible();
    await expectNoAxeViolations(page, 'sign-out dialog');
    await page.keyboard.press('Escape');
    // Named: a toast is an alertdialog too and may still be on screen.
    await expect(page.getByRole('alertdialog', { name: '¿Cerrar sesión?' })).toBeHidden();

    await context.setOffline(true);
    await expect(syncIndicator(page)).toHaveAccessibleName('Sincronización: Sin conexión');
    await expectNoAxeViolations(page, 'account offline');
    await page
      .getByRole('navigation', { name: 'Principal' })
      .getByRole('link', { name: 'Buscar' })
      .click();
    await expect(page.getByText('Buscar necesita conexión')).toBeVisible();
    await expectNoAxeViolations(page, 'search offline');
  });
});
