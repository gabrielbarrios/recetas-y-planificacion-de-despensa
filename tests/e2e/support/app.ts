import AxeBuilder from '@axe-core/playwright';
import { expect, test as base, type BrowserContext, type Page } from '@playwright/test';
import { API_URL } from '../../support/env';
import { newCredentials, uuid, type Credentials } from '../../support/ids';

export { newCredentials, type Credentials };

export interface ApiUser extends Credentials {
  id: number;
  jwt: string;
}

/** Console noise that is the browser reporting an HTTP status or a dropped connection. */
const NETWORK_NOISE = /Failed to load resource|net::ERR_|ERR_INTERNET_DISCONNECTED/;

interface Fixtures {
  /** Uncaught exceptions and console errors seen by the test; asserted empty at teardown. */
  problems: string[];
}

export const test = base.extend<Fixtures>({
  problems: [
    async ({ context }, use) => {
      const problems: string[] = [];
      const watch = (page: Page) => {
        page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`));
        page.on('console', (message) => {
          if (message.type() === 'error' && !NETWORK_NOISE.test(message.text())) {
            problems.push(`console.error: ${message.text()}`);
          }
        });
        page.on('response', (response) => {
          if (response.status() >= 500)
            problems.push(`HTTP ${response.status()} ${response.url()}`);
        });
      };
      context.pages().forEach(watch);
      context.on('page', watch);
      await use(problems);
      expect(problems, 'uncaught errors, console errors or 5xx responses during the test').toEqual(
        [],
      );
    },
    { auto: true },
  ],
});

export { expect };

/** Creates an account through the API (for tests whose subject is not the sign-up form). */
export async function apiUser(prefix = 'e2e'): Promise<ApiUser> {
  const credentials = newCredentials(prefix);
  const response = await fetch(`${API_URL}/auth/local/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(credentials),
  });
  if (!response.ok)
    throw new Error(
      `register ${credentials.username}: ${response.status} ${await response.text()}`,
    );
  const body = (await response.json()) as { jwt: string; user: { id: number } };
  return { ...credentials, id: body.user.id, jwt: body.jwt };
}

export async function apiCreateStore(user: ApiUser, name: string): Promise<string> {
  const uid = uuid();
  const response = await fetch(`${API_URL}/stores/${uid}`, {
    method: 'PUT',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${user.jwt}`,
      'idempotency-key': uuid(),
    },
    body: JSON.stringify({ baseVersion: 0, data: { name } }),
  });
  if (response.status !== 201)
    throw new Error(`create store: ${response.status} ${await response.text()}`);
  return uid;
}

export const h1 = (page: Page, name: string | RegExp) =>
  page.getByRole('heading', { level: 1, name });

/** The app shell is up: initial download finished and the section heading is shown. */
export async function expectInApp(page: Page, heading: string | RegExp = 'Home'): Promise<void> {
  await expect(h1(page, heading)).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole('navigation', { name: 'Principal' })).toBeVisible();
}

export async function fillLogin(page: Page, identifier: string, password: string): Promise<void> {
  await page.getByLabel('Usuario o correo').fill(identifier);
  await page.getByLabel('Contraseña', { exact: true }).fill(password);
}

export async function signIn(page: Page, user: Credentials, path = '/login/'): Promise<void> {
  await page.goto(path);
  await expect(h1(page, 'Inicia sesión')).toBeVisible();
  await fillLogin(page, user.username, user.password);
  await page.getByRole('button', { name: 'Iniciar sesión' }).click();
}

export async function fillRegister(
  page: Page,
  user: Credentials,
  confirmation = user.password,
): Promise<void> {
  await page.getByLabel('Nombre de usuario').fill(user.username);
  await page.getByLabel('Correo').fill(user.email);
  await page.getByLabel('Contraseña', { exact: true }).fill(user.password);
  await page.getByLabel('Confirmar contraseña').fill(confirmation);
}

export async function signOut(page: Page): Promise<void> {
  await page
    .getByRole('navigation', { name: 'Principal' })
    .getByRole('link', { name: 'Cuenta' })
    .click();
  await expect(h1(page, 'Cuenta')).toBeVisible();
  await page.getByRole('button', { name: 'Cerrar sesión' }).click();
  const dialog = page.getByRole('alertdialog', { name: '¿Cerrar sesión?' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Cerrar sesión' }).click();
  await expect(h1(page, 'Inicia sesión')).toBeVisible();
}

/** A new signed-in page for an API-created user. */
export async function signedIn(page: Page, prefix = 'e2e'): Promise<ApiUser> {
  const user = await apiUser(prefix);
  await signIn(page, user);
  await expectInApp(page);
  return user;
}

export const syncIndicator = (page: Page) => page.getByRole('button', { name: /^Sincronización:/ });

export async function localDatabases(page: Page): Promise<string[]> {
  return page.evaluate(async () =>
    (await indexedDB.databases())
      .map((db) => db.name ?? '')
      .filter((name) => name.startsWith('despensa')),
  );
}

/** Rows of one table of a local database, read with plain IndexedDB. */
export async function localRows(
  page: Page,
  database: string,
  table: string,
): Promise<Record<string, unknown>[]> {
  return page.evaluate(
    ({ database, table }) =>
      new Promise<Record<string, unknown>[]>((resolve, reject) => {
        const open = indexedDB.open(database);
        open.onerror = () => reject(new Error(`cannot open ${database}`));
        open.onsuccess = () => {
          const db = open.result;
          if (!db.objectStoreNames.contains(table)) {
            db.close();
            resolve([]);
            return;
          }
          const request = db.transaction(table, 'readonly').objectStore(table).getAll();
          request.onsuccess = () => {
            db.close();
            resolve(request.result as Record<string, unknown>[]);
          };
          request.onerror = () => reject(new Error(`cannot read ${table}`));
        };
      }),
    { database, table },
  );
}

export async function refreshCookie(context: BrowserContext) {
  return (await context.cookies()).find((cookie) => cookie.name === 'strapi_up_refresh');
}

/** Waits until the service worker controls the page, so offline reloads are served from cache. */
export async function waitForServiceWorker(page: Page): Promise<void> {
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller) {
      await new Promise<void>((resolve) =>
        navigator.serviceWorker.addEventListener('controllerchange', () => resolve(), {
          once: true,
        }),
      );
    }
  });
}

const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22a', 'wcag22aa'];

/** Zero axe violations for WCAG 2.0/2.1/2.2 A and AA. */
export async function expectNoAxeViolations(page: Page, state: string): Promise<void> {
  // React Aria announces a toast by pointing a hidden `role="img"` node at its
  // title for 7 s (LiveAnnouncer). Once the toast closes the reference dangles
  // and axe reports role-img-alt on a node no user can reach. Library internals,
  // tracked as a known limitation in the QA report; everything else is scanned.
  // Dialogs and overlays fade in and out: a scan taken mid-transition reads
  // blended colours and reports contrast failures that no settled state has.
  await page.evaluate(async () => {
    const finite = document
      .getAnimations()
      .filter((animation) => animation.effect?.getComputedTiming().endTime !== Infinity);
    await Promise.allSettled(finite.map((animation) => animation.finished));
  });
  const results = await new AxeBuilder({ page })
    .withTags(AXE_TAGS)
    .exclude('[data-live-announcer]')
    .analyze();
  const found = results.violations.map((violation) => ({
    rule: violation.id,
    impact: violation.impact,
    help: violation.help,
    nodes: violation.nodes.map(
      (node) => `${node.target.join(' ')} :: ${node.failureSummary ?? ''}`,
    ),
  }));
  expect(found, `axe violations on: ${state}`).toEqual([]);
}
