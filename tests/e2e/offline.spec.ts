import { API_URL } from '../support/env';
import {
  apiCreateStore,
  apiUser,
  expect,
  expectInApp,
  h1,
  localDatabases,
  localRows,
  refreshCookie,
  signIn,
  signOut,
  signedIn,
  syncIndicator,
  test,
  waitForServiceWorker,
} from './support/app';

test.describe('offline (service worker)', () => {
  test('a deep route reloads offline and shows the offline state', async ({ page, context }) => {
    await signedIn(page, 'offline');
    await waitForServiceWorker(page);
    await context.setOffline(true);
    for (const [path, heading] of [
      ['/recetas/', 'Recetas'],
      ['/cuenta/', 'Cuenta'],
      ['/despensa/', 'Despensa'],
      ['/', 'Home'],
    ] as const) {
      await page.goto(path);
      await expectInApp(page, heading);
      await expect(syncIndicator(page)).toHaveAccessibleName('Sincronización: Sin conexión');
    }
    await page.reload();
    await expectInApp(page, 'Home');
    await page.goto('/buscar/');
    await expect(page.getByText('Buscar necesita conexión')).toBeVisible();

    await context.setOffline(false);
    await expect(syncIndicator(page)).toHaveAccessibleName('Sincronización: Al día', {
      timeout: 20_000,
    });
  });

  test('local data is still there after an offline reload', async ({ page, context }) => {
    const user = await apiUser('offdata');
    const uid = await apiCreateStore(user, 'Tienda sin red');
    await signIn(page, user);
    await expectInApp(page);
    await waitForServiceWorker(page);
    await context.setOffline(true);
    await page.reload();
    await expectInApp(page);
    const rows = await localRows(page, `despensa-${user.id}`, 'stores');
    expect(rows.map((row) => row.uid)).toEqual([uid]);
  });

  test('auth screens say they need a connection', async ({ page, context }) => {
    await page.goto('/login/');
    await waitForServiceWorker(page);
    await context.setOffline(true);
    for (const path of ['/login/', '/registro/', '/recuperar/', '/restablecer/?code=abc']) {
      await page.goto(path);
      const alert = page.getByText(
        'Esta pantalla necesita internet. Cuando la recuperes podrás continuar.',
      );
      await expect(alert).toBeVisible();
      await expect(page.getByText('Sin conexión', { exact: true })).toBeVisible();
    }
    await context.setOffline(false);
    await expect(page.getByText('Esta pantalla necesita internet.')).toBeHidden();
  });

  test('a private route visited offline without a session still goes to login', async ({
    page,
    context,
  }) => {
    await page.goto('/login/');
    await waitForServiceWorker(page);
    await context.setOffline(true);
    await page.goto('/recetas/');
    await expect(h1(page, 'Inicia sesión')).toBeVisible();
    await expect(page).toHaveURL(/\/login\/\?next=%2Frecetas%2F$/);
  });

  test('an unknown route offline shows the not-found page, not a browser error', async ({
    page,
    context,
  }) => {
    await page.goto('/login/');
    await waitForServiceWorker(page);
    await context.setOffline(true);
    await page.goto('/no-existe-offline/');
    await expect(page.getByText('Esta página no existe')).toBeVisible();
  });

  test('signing out offline removes the local data and the server session', async ({
    page,
    context,
  }) => {
    await signedIn(page, 'offout');
    await waitForServiceWorker(page);
    const cookie = await refreshCookie(context);
    await context.setOffline(true);
    await signOut(page);
    expect(await localDatabases(page)).toEqual([]);
    await context.setOffline(false);
    await page.reload();
    await expect(h1(page, 'Inicia sesión')).toBeVisible();
    // Give a deferred sign-out the chance to reach the server once the connection is back.
    await page.waitForTimeout(3_000);
    const response = await fetch(`${API_URL}/auth/refresh`, {
      method: 'POST',
      headers: {
        cookie: `strapi_up_refresh=${cookie?.value ?? ''}`,
        'content-type': 'application/json',
      },
      body: '{}',
    });
    expect(response.status, 'the refresh token of a signed-out session must not work').toBe(401);
  });

  test('the web manifest is installable: name, standalone display and icons that exist', async ({
    page,
  }) => {
    const response = await page.request.get('/manifest.webmanifest');
    expect(response.status()).toBe(200);
    const manifest = (await response.json()) as {
      name: string;
      display: string;
      start_url: string;
      icons: { src: string; sizes: string; purpose?: string }[];
    };
    expect(manifest.name).toBe('Despensa');
    expect(manifest.display).toBe('standalone');
    expect(manifest.start_url).toBeTruthy();
    expect(manifest.icons.some((icon) => icon.sizes === '512x512')).toBe(true);
    expect(manifest.icons.some((icon) => icon.purpose?.includes('maskable'))).toBe(true);
    for (const icon of manifest.icons) {
      const image = await page.request.get(icon.src);
      expect(image.status(), icon.src).toBe(200);
      expect(image.headers()['content-type']).toContain('image/png');
    }
  });
});
