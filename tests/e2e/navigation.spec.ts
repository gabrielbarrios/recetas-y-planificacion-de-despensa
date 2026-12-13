import { expect, expectInApp, h1, signedIn, syncIndicator, test } from './support/app';

const SECTIONS = [
  { name: 'Home', path: '/', title: 'Home · Despensa' },
  { name: 'Recetas', path: '/recetas/', title: 'Recetas · Despensa' },
  { name: 'Despensa', path: '/despensa/', title: 'Despensa · Despensa' },
  { name: 'Buscar', path: '/buscar/', title: 'Buscar · Despensa' },
  { name: 'Cuenta', path: '/cuenta/', title: 'Cuenta · Despensa' },
];

test.describe('navigation shell', () => {
  test('five sections: title, aria-current and focus on the main heading', async ({ page }) => {
    await signedIn(page, 'nav');
    const nav = page.getByRole('navigation', { name: 'Principal' });
    await expect(nav.getByRole('link')).toHaveText(
      SECTIONS.map((section) => new RegExp(section.name)),
    );
    // Start away from Home so every section is reached by a client-side navigation.
    for (const section of [...SECTIONS.slice(1), SECTIONS[0]!]) {
      await nav.getByRole('link', { name: section.name, exact: true }).click();
      await expect(page).toHaveURL(new RegExp(`:\\d+${section.path}$`));
      await expect(page).toHaveTitle(section.title);
      await expect(h1(page, section.name)).toBeVisible();
      await expect(page.locator('main h1')).toBeFocused();
      await expect(nav.locator('[aria-current="page"]')).toHaveCount(1);
      await expect(nav.locator('[aria-current="page"]')).toHaveText(new RegExp(section.name));
      await expect(page.locator('h1')).toHaveCount(1);
    }
  });

  test('each section loads directly with its own title', async ({ page }) => {
    await signedIn(page, 'directo');
    for (const section of SECTIONS) {
      await page.goto(section.path);
      await expectInApp(page, section.name);
      await expect(page).toHaveTitle(section.title);
      await expect(
        page.getByRole('navigation', { name: 'Principal' }).locator('[aria-current="page"]'),
      ).toHaveText(new RegExp(section.name));
    }
  });

  test('auth screens have their own titles', async ({ page }) => {
    for (const [path, title] of [
      ['/login/', 'Iniciar sesión · Despensa'],
      ['/registro/', 'Crear cuenta · Despensa'],
      ['/recuperar/', 'Recuperar contraseña · Despensa'],
      ['/restablecer/', 'Restablecer contraseña · Despensa'],
    ] as const) {
      await page.goto(path);
      await expect(page).toHaveTitle(title);
      await expect(page.locator('h1')).toHaveCount(1);
    }
  });

  test('top navbar on desktop, bottom bar on mobile', async ({ page }, testInfo) => {
    await signedIn(page, 'barra');
    const nav = page.getByRole('navigation', { name: 'Principal' });
    await expect(nav).toHaveCount(1);
    const box = await nav.boundingBox();
    const viewport = page.viewportSize();
    if (!box || !viewport) throw new Error('no layout');
    if (testInfo.project.name === 'desktop') {
      expect(box.y).toBeLessThan(80);
      expect(box.y + box.height).toBeLessThan(viewport.height / 2);
    } else {
      expect(box.y + box.height).toBeGreaterThan(viewport.height - 2);
      expect(box.y).toBeGreaterThan(viewport.height / 2);
      expect(box.width).toBeGreaterThan(viewport.width - 2);
    }
    // The bar stays in place when the page scrolls.
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    const after = await nav.boundingBox();
    if (testInfo.project.name === 'mobile') expect(after?.y).toBeCloseTo(box.y, 0);
  });

  test('skip link is the first tab stop and moves focus to the content', async ({ page }) => {
    await signedIn(page, 'skip');
    await page.goto('/recetas/');
    await expectInApp(page, 'Recetas');
    await page.locator('body').focus();
    await page.keyboard.press('Tab');
    const skip = page.getByRole('link', { name: 'Saltar al contenido' });
    await expect(skip).toBeFocused();
    await expect(skip).toBeInViewport();
    await page.keyboard.press('Enter');
    expect(await page.evaluate(() => document.activeElement?.closest('#contenido') !== null)).toBe(
      true,
    );
  });

  test('sync indicator tells the state in text and opens its panel', async ({ page, context }) => {
    await signedIn(page, 'sync');
    const indicator = syncIndicator(page);
    await expect(indicator).toHaveAccessibleName('Sincronización: Al día');
    await expect(indicator).toContainText('Al día');
    await indicator.click();
    await expect(page.getByText(/Última sincronización/)).toBeVisible();
    const syncNow = page.getByRole('button', { name: 'Sincronizar ahora' });
    await expect(syncNow).toBeVisible();
    await syncNow.click();
    await page.keyboard.press('Escape');
    await expect(syncNow).toBeHidden();
    await expect(indicator).toBeFocused();

    await context.setOffline(true);
    await expect(indicator).toHaveAccessibleName('Sincronización: Sin conexión');
    await expect(indicator).toContainText('Sin conexión');
    await context.setOffline(false);
    await expect(indicator).toHaveAccessibleName('Sincronización: Al día');
  });

  test('browser back and forward keep working between sections', async ({ page }) => {
    await signedIn(page, 'historial');
    const nav = page.getByRole('navigation', { name: 'Principal' });
    await nav.getByRole('link', { name: 'Recetas', exact: true }).click();
    await expect(h1(page, 'Recetas')).toBeVisible();
    await nav.getByRole('link', { name: 'Buscar', exact: true }).click();
    await expect(h1(page, 'Buscar')).toBeVisible();
    await page.goBack();
    await expect(h1(page, 'Recetas')).toBeVisible();
    await expect(page).toHaveTitle('Recetas · Despensa');
    await page.goForward();
    await expect(h1(page, 'Buscar')).toBeVisible();
  });
});
