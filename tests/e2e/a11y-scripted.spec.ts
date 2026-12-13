import type { Page } from '@playwright/test';
import {
  apiUser,
  expect,
  expectInApp,
  fillLogin,
  h1,
  newCredentials,
  signedIn,
  syncIndicator,
  test,
} from './support/app';

const AUTH_PATHS = [
  '/login/',
  '/registro/',
  '/recuperar/',
  '/restablecer/?code=abc',
  '/restablecer/',
];
const APP_PATHS = ['/', '/recetas/', '/despensa/', '/buscar/', '/cuenta/'];

/** Presses Tab until the element with `id` has focus. Fails when it is not reachable. */
async function tabTo(page: Page, id: string, max = 12): Promise<void> {
  for (let i = 0; i < max; i += 1) {
    await page.keyboard.press('Tab');
    if ((await page.evaluate(() => document.activeElement?.id)) === id) return;
  }
  throw new Error(`#${id} is not reachable with Tab within ${max} stops`);
}

async function tabToName(page: Page, role: string, name: string, max = 25): Promise<void> {
  for (let i = 0; i < max; i += 1) {
    await page.keyboard.press('Tab');
    const found = await page.evaluate(
      ({ role, name }) => {
        const el = document.activeElement;
        if (!el) return false;
        const elRole =
          el.getAttribute('role') ??
          (el.tagName === 'A' ? 'link' : el.tagName === 'BUTTON' ? 'button' : '');
        const label = (el.getAttribute('aria-label') ?? el.textContent ?? '').trim();
        return elRole === role && label === name;
      },
      { role, name },
    );
    if (found) return;
  }
  throw new Error(`${role} "${name}" is not reachable with Tab within ${max} stops`);
}

interface TabStop {
  label: string;
  indicator: boolean;
  obscuredBy: string | null;
  inViewport: boolean;
}

/** Walks every tab stop of the page once and measures the focus indicator and what covers it. */
async function walkTabStops(page: Page, max = 40): Promise<TabStop[]> {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  const stops: TabStop[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < max; i += 1) {
    await page.keyboard.press('Tab');
    // Let scroll-into-view and focus transitions settle.
    await page.waitForTimeout(120);
    const stop = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      if (!el || el === document.body) return null;
      const key = `${el.tagName}#${el.id}|${el.getAttribute('aria-label') ?? ''}|${(el.textContent ?? '').trim().slice(0, 40)}|${el.getAttribute('href') ?? ''}`;
      const hasIndicator = (node: Element): boolean => {
        const style = getComputedStyle(node);
        const outline = style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) >= 1;
        const shadow = style.boxShadow !== 'none' && style.boxShadow !== '';
        return outline || shadow;
      };
      // The indicator may be drawn by the element or by a wrapper reacting to :focus-within.
      let indicator = hasIndicator(el);
      for (
        let up = el.parentElement, depth = 0;
        !indicator && up && depth < 2;
        up = up.parentElement, depth += 1
      ) {
        indicator =
          up.matches(':focus-within') &&
          getComputedStyle(up).outlineStyle !== 'none' &&
          parseFloat(getComputedStyle(up).outlineWidth) >= 1;
      }
      const rect = el.getBoundingClientRect();
      const inViewport =
        rect.bottom > 0 && rect.top < innerHeight && rect.right > 0 && rect.left < innerWidth;
      // 2.4.11: some part of the focused element must stay visible; look for author content on top.
      const points: Array<[number, number]> = [
        [rect.left + rect.width / 2, rect.top + rect.height / 2],
        [rect.left + 2, rect.top + 2],
        [rect.right - 2, rect.top + 2],
        [rect.left + 2, rect.bottom - 2],
        [rect.right - 2, rect.bottom - 2],
      ];
      let covered = 0;
      let cover = '';
      for (const [x, y] of points) {
        if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) {
          covered += 1;
          cover = cover || 'viewport edge';
          continue;
        }
        const top = document.elementFromPoint(x, y);
        if (top && !el.contains(top) && !top.contains(el)) {
          covered += 1;
          cover = `${top.tagName.toLowerCase()}.${String(top.className).slice(0, 60)}`;
        }
      }
      return {
        key,
        label: key,
        indicator,
        obscuredBy: covered === points.length ? cover : null,
        inViewport,
      };
    });
    if (!stop) continue;
    if (seen.has(stop.key)) break;
    seen.add(stop.key);
    stops.push({
      label: stop.label,
      indicator: stop.indicator,
      obscuredBy: stop.obscuredBy,
      inViewport: stop.inViewport,
    });
  }
  return stops;
}

async function horizontalOverflow(
  page: Page,
): Promise<{ scrollWidth: number; innerWidth: number; culprits: string[] }> {
  return page.evaluate(() => {
    const culprits: string[] = [];
    for (const el of Array.from(document.querySelectorAll<HTMLElement>('body *'))) {
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;
      const style = getComputedStyle(el);
      if (style.visibility === 'hidden' || (style.position === 'fixed' && rect.right <= innerWidth))
        continue;
      // Visually hidden helpers (sr-only) are 1 px and clipped on purpose.
      if (rect.width <= 1 || rect.height <= 1) continue;
      if (rect.right > innerWidth + 1 || rect.left < -1) {
        culprits.push(
          `${el.tagName.toLowerCase()}.${String(el.className).slice(0, 50)} [${Math.round(rect.left)}..${Math.round(rect.right)}]`,
        );
      }
    }
    return {
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth,
      culprits: culprits.slice(0, 8),
    };
  });
}

/** Elements whose own text is cut off by a clipping box. */
async function clippedText(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out: string[] = [];
    for (const el of Array.from(document.querySelectorAll<HTMLElement>('body *'))) {
      const style = getComputedStyle(el);
      const hasText = Array.from(el.childNodes).some(
        (n) => n.nodeType === 3 && (n.textContent ?? '').trim() !== '',
      );
      if (!hasText || el.clientWidth <= 1 || el.clientHeight <= 1) continue;
      // Deliberate truncation with an ellipsis (recipe card titles): the whole
      // name is in the link's accessible name and in the recipe's own screen.
      const clamp = style.getPropertyValue('-webkit-line-clamp');
      if (clamp !== '' && clamp !== 'none') continue;
      const clipsX = style.overflowX !== 'visible' && el.scrollWidth > el.clientWidth + 1;
      const clipsY =
        style.overflowY !== 'visible' &&
        style.overflowY !== 'auto' &&
        style.overflowY !== 'scroll' &&
        el.scrollHeight > el.clientHeight + 1;
      if (clipsX || clipsY)
        out.push(
          `${el.tagName.toLowerCase()}.${String(el.className).slice(0, 50)} "${(el.textContent ?? '').trim().slice(0, 30)}"`,
        );
    }
    return out;
  });
}

test.describe('keyboard', () => {
  test('sign up, sign out and sign in using only the keyboard', async ({ page }) => {
    const user = newCredentials('teclado');
    await page.goto('/registro/');
    await expect(h1(page, 'Crea tu cuenta')).toBeVisible();
    await tabTo(page, 'registro-username');
    await page.keyboard.type(user.username);
    await tabTo(page, 'registro-email');
    await page.keyboard.type(user.email);
    await tabTo(page, 'registro-password');
    await page.keyboard.type(user.password);
    await tabTo(page, 'registro-passwordConfirmation');
    await page.keyboard.type(user.password);
    await page.keyboard.press('Enter');
    await expectInApp(page);

    await tabToName(page, 'link', 'Cuenta');
    await page.keyboard.press('Enter');
    await expect(h1(page, 'Cuenta')).toBeFocused();
    await tabToName(page, 'button', 'Cerrar sesión');
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('alertdialog', { name: '¿Cerrar sesión?' });
    await expect(dialog).toBeVisible();
    // Focus is trapped in the dialog: a few Tabs never leave it.
    for (let i = 0; i < 5; i += 1) {
      await page.keyboard.press('Tab');
      expect(
        await page.evaluate(() => document.activeElement?.closest('[role="alertdialog"]') !== null),
      ).toBe(true);
    }
    // Escape closes and returns focus to the button that opened it.
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(page.getByRole('button', { name: 'Cerrar sesión' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(dialog.getByRole('button', { name: 'Cancelar' })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(dialog.getByRole('button', { name: 'Cerrar sesión' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(h1(page, 'Inicia sesión')).toBeVisible();

    await tabTo(page, 'login-identifier');
    await page.keyboard.type(user.username);
    await tabTo(page, 'login-password');
    await page.keyboard.type(user.password);
    // The show-password toggle is operable with the keyboard and keeps what was typed.
    await page.keyboard.press('Tab');
    await expect(page.getByRole('button', { name: 'Mostrar contraseña' })).toBeFocused();
    await page.keyboard.press('Space');
    await expect(page.locator('#login-password')).toHaveAttribute('type', 'text');
    await expect(page.locator('#login-password')).toHaveValue(user.password);
    await tabToName(page, 'button', 'Iniciar sesión');
    await page.keyboard.press('Enter');
    await expectInApp(page);
  });

  test('every tab stop shows a focus indicator and is not hidden by fixed bars (2.4.7, 2.4.11)', async ({
    page,
  }) => {
    // A short viewport forces scrolling so sticky or fixed bars can get in the way.
    const width = page.viewportSize()?.width ?? 1280;
    await page.setViewportSize({ width, height: 420 });
    const failures: string[] = [];
    const check = async (path: string) => {
      const stops = await walkTabStops(page);
      expect(stops.length, `${path} has tab stops`).toBeGreaterThan(1);
      for (const stop of stops) {
        if (!stop.indicator) failures.push(`${path}: no visible focus indicator on ${stop.label}`);
        if (!stop.inViewport)
          failures.push(`${path}: focused element is off screen: ${stop.label}`);
        else if (stop.obscuredBy)
          failures.push(`${path}: ${stop.label} entirely covered by ${stop.obscuredBy}`);
      }
    };
    for (const path of AUTH_PATHS) {
      await page.goto(path);
      await expect(page.locator('h1')).toBeVisible();
      await check(path);
    }
    await signedIn(page, 'foco');
    for (const path of APP_PATHS) {
      await page.goto(path);
      await expect(page.locator('main h1')).toBeVisible();
      await check(path);
    }
    expect(failures).toEqual([]);
  });

  test('no keyboard trap and logical order on the sign-up form (2.1.2, 2.4.3)', async ({
    page,
  }) => {
    await page.goto('/registro/');
    await expect(h1(page, 'Crea tu cuenta')).toBeVisible();
    const order: string[] = [];
    for (let i = 0; i < 14; i += 1) {
      await page.keyboard.press('Tab');
      order.push(
        await page.evaluate(
          () => document.activeElement?.id || document.activeElement?.textContent?.trim() || '',
        ),
      );
    }
    const fields = order.filter((id) => id.startsWith('registro-'));
    expect(fields.slice(0, 4)).toEqual([
      'registro-username',
      'registro-email',
      'registro-password',
      'registro-passwordConfirmation',
    ]);
    // Shift+Tab goes back: no trap.
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Shift+Tab');
    expect(await page.evaluate(() => document.activeElement !== document.body)).toBe(true);
  });
});

test.describe('forms', () => {
  test('errors are tied to their fields and announced (3.3.1, 3.3.3, 4.1.3)', async ({ page }) => {
    await page.goto('/registro/');
    await page.getByRole('button', { name: 'Crear cuenta' }).click();
    await expect(page.getByText(/^Revisa 4 campos/)).toBeVisible();
    for (const id of [
      'registro-username',
      'registro-email',
      'registro-password',
      'registro-passwordConfirmation',
    ]) {
      const field = page.locator(`#${id}`);
      await expect(field).toHaveAttribute('aria-invalid', 'true');
      const description = await field.evaluate((el) =>
        (el.getAttribute('aria-describedby') ?? '')
          .split(/\s+/)
          .map((ref) => document.getElementById(ref)?.textContent?.trim() ?? '')
          .join(' ')
          .trim(),
      );
      expect(
        description.length,
        `${id} has an error text linked with aria-describedby`,
      ).toBeGreaterThan(5);
      // Required is exposed either natively or with aria-required (React Aria's ARIA validation mode).
      expect(
        await field.evaluate(
          (el) => el.hasAttribute('required') || el.getAttribute('aria-required') === 'true',
        ),
        `${id} is exposed as required`,
      ).toBe(true);
    }
    // The summary takes focus (so it is read) and each entry jumps to its field.
    const summary = page.locator(':focus');
    await expect(summary).toContainText('Revisa 4 campos');
    await page
      .getByRole('link', { name: /correo/i })
      .first()
      .click();
    await expect(page.locator('#registro-email')).toBeFocused();
    // Fixing a field clears its error state.
    await page.locator('#registro-email').fill('bien@example.test');
    await page.getByRole('button', { name: 'Crear cuenta' }).click();
    await expect(page.locator('#registro-email')).not.toHaveAttribute('aria-invalid', 'true');
    await expect(page.getByText(/^Revisa 3 campos/)).toBeVisible();
  });

  test('server errors and status messages use live regions (4.1.3)', async ({ page }) => {
    const user = await apiUser('vivo');
    await page.goto('/login/');
    await fillLogin(page, user.username, 'mala-clave-1');
    await page.getByRole('button', { name: 'Iniciar sesión' }).click();
    const alert = page
      .getByText('El usuario o la contraseña no coinciden')
      .locator('xpath=ancestor-or-self::*[@role="alert" or @role="status" or @aria-live][1]');
    await expect(alert).toBeVisible();
    await fillLogin(page, user.username, user.password);
    await page.getByRole('button', { name: 'Iniciar sesión' }).click();
    await expectInApp(page);
    await page.goto('/cuenta/');
    await page.getByRole('button', { name: 'Sincronizar ahora' }).click();
    const toast = page
      .getByText('Todo está sincronizado')
      .locator(
        'xpath=ancestor-or-self::*[@role="alert" or @role="status" or @aria-live or @role="alertdialog"][1]',
      );
    await expect(toast).toBeVisible();
  });

  test('autocomplete tokens identify every field (1.3.5)', async ({ page }) => {
    const expected: Array<[string, Record<string, string>]> = [
      ['/login/', { 'login-identifier': 'username', 'login-password': 'current-password' }],
      [
        '/registro/',
        {
          'registro-username': 'username',
          'registro-email': 'email',
          'registro-password': 'new-password',
          'registro-passwordConfirmation': 'new-password',
        },
      ],
      ['/restablecer/?code=abc', { 'restablecer-password': 'new-password' }],
    ];
    for (const [path, fields] of expected) {
      await page.goto(path);
      for (const [id, token] of Object.entries(fields)) {
        await expect(page.locator(`#${id}`), `${path} #${id}`).toHaveAttribute(
          'autocomplete',
          token,
        );
        await expect(page.locator(`#${id}`)).toHaveAttribute('name', /.+/);
      }
    }
    await page.goto('/recuperar/');
    await expect(page.getByLabel('Correo')).toHaveAttribute('autocomplete', 'email');
    await expect(page.getByLabel('Correo')).toHaveAttribute('type', 'email');
  });

  test('password fields accept paste and do not fight password managers (3.3.8)', async ({
    page,
  }) => {
    for (const [path, ids] of [
      ['/login/', ['login-identifier', 'login-password']],
      ['/registro/', ['registro-password', 'registro-passwordConfirmation']],
      ['/restablecer/?code=abc', ['restablecer-password']],
    ] as const) {
      await page.goto(path);
      for (const id of ids) {
        const field = page.locator(`#${id}`);
        await field.focus();
        const result = await field.evaluate((el: HTMLInputElement) => {
          const data = new DataTransfer();
          data.setData('text/plain', 'Pegada-desde-el-gestor-1');
          const paste = new ClipboardEvent('paste', {
            clipboardData: data,
            bubbles: true,
            cancelable: true,
          });
          const allowed = el.dispatchEvent(paste);
          return {
            allowed,
            readOnly: el.readOnly,
            autocomplete: el.autocomplete,
            onpaste: el.getAttribute('onpaste'),
          };
        });
        expect(result, `${path} #${id}`).toMatchObject({
          allowed: true,
          readOnly: false,
          onpaste: null,
        });
        expect(result.autocomplete).not.toBe('off');
        // What a password manager does: set the value in one go.
        await field.fill('Pegada-desde-el-gestor-1');
        await expect(field).toHaveValue('Pegada-desde-el-gestor-1');
      }
    }
  });
});

test.describe('layout and presentation', () => {
  test('page language is declared (3.1.1)', async ({ page }) => {
    for (const path of ['/login/', '/no-existe/']) {
      await page.goto(path);
      await expect(page.locator('html')).toHaveAttribute('lang', /^es(-[A-Z]{2})?$/);
    }
    const viewport = await page.locator('meta[name="viewport"]').getAttribute('content');
    // 1.4.4: zoom must not be disabled.
    expect(viewport ?? '').not.toMatch(
      /user-scalable\s*=\s*(no|0)|maximum-scale\s*=\s*[0-4](\.\d+)?\b/,
    );
  });

  test('targets are at least 24 by 24 CSS px (2.5.8)', async ({ page }) => {
    const small: string[] = [];
    const measure = async (path: string) => {
      const found = await page.evaluate(() => {
        const out: string[] = [];
        const targets = Array.from(
          document.querySelectorAll<HTMLElement>(
            'a[href], button, input, select, textarea, [role="button"], [role="link"], [tabindex="0"]',
          ),
        ).filter((el) => {
          const rect = el.getBoundingClientRect();
          const style = getComputedStyle(el);
          return (
            rect.width > 1 &&
            rect.height > 1 &&
            style.visibility !== 'hidden' &&
            !el.closest('[aria-hidden="true"]')
          );
        });
        for (const el of targets) {
          const rect = el.getBoundingClientRect();
          if (rect.width >= 24 && rect.height >= 24) continue;
          // Exception "inline": a link inside a sentence.
          const inline =
            el.tagName === 'A' &&
            getComputedStyle(el).display.startsWith('inline') &&
            (el.parentElement?.textContent ?? '').trim().length >
              (el.textContent ?? '').trim().length;
          // Exception "spacing": a 24 px circle centred on the target touches no other target.
          const cx = rect.left + rect.width / 2;
          const cy = rect.top + rect.height / 2;
          const spaced = targets.every((other) => {
            if (other === el || other.contains(el) || el.contains(other)) return true;
            const o = other.getBoundingClientRect();
            const dx = Math.max(o.left - cx, 0, cx - o.right);
            const dy = Math.max(o.top - cy, 0, cy - o.bottom);
            return Math.hypot(dx, dy) >= 12;
          });
          out.push(
            `${el.tagName.toLowerCase()} "${(el.getAttribute('aria-label') ?? el.textContent ?? '').trim().slice(0, 30)}" ${Math.round(rect.width)}x${Math.round(rect.height)}${inline ? ' (inline)' : ''}${spaced ? ' (spaced)' : ''}`,
          );
        }
        return out;
      });
      for (const item of found)
        if (!/\((inline|spaced)\)/.test(item)) small.push(`${path}: ${item}`);
    };
    for (const path of AUTH_PATHS) {
      await page.goto(path);
      await expect(page.locator('h1')).toBeVisible();
      await measure(path);
    }
    await signedIn(page, 'tam');
    for (const path of APP_PATHS) {
      await page.goto(path);
      await expect(page.locator('main h1')).toBeVisible();
      await measure(path);
    }
    await page.getByRole('button', { name: 'Cerrar sesión' }).click();
    await expect(page.getByRole('alertdialog')).toBeVisible();
    await measure('sign-out dialog');
    expect(small).toEqual([]);
  });

  for (const [label, size] of [
    ['320 px wide (1.4.10)', { width: 320, height: 640 }],
    ['200 % zoom of 1280 x 800 (1.4.4)', { width: 640, height: 400 }],
  ] as const) {
    test(`reflow: no horizontal scroll and no clipped text at ${label}`, async ({ page }) => {
      await page.setViewportSize(size);
      const failures: string[] = [];
      const check = async (state: string) => {
        const overflow = await horizontalOverflow(page);
        if (overflow.scrollWidth > overflow.innerWidth + 1 || overflow.culprits.length > 0) {
          failures.push(
            `${state}: scrollWidth ${overflow.scrollWidth} > ${overflow.innerWidth}; ${overflow.culprits.join(', ')}`,
          );
        }
        for (const clipped of await clippedText(page))
          failures.push(`${state}: clipped ${clipped}`);
      };
      for (const path of AUTH_PATHS) {
        await page.goto(path);
        await expect(page.locator('h1')).toBeVisible();
        await check(path);
      }
      await page.goto('/registro/');
      await page.getByRole('button', { name: 'Crear cuenta' }).click();
      await expect(page.getByText(/^Revisa 4 campos/)).toBeVisible();
      await check('/registro/ with errors');
      await signedIn(page, 'reflow');
      for (const path of APP_PATHS) {
        await page.goto(path);
        await expect(page.locator('main h1')).toBeVisible();
        await expect(page.getByRole('navigation', { name: 'Principal' })).toBeVisible();
        await check(path);
      }
      await syncIndicator(page).click();
      await expect(page.getByRole('button', { name: 'Sincronizar ahora' }).first()).toBeVisible();
      await check('sync panel');
      await page.keyboard.press('Escape');
      await page.getByRole('button', { name: 'Cerrar sesión' }).click();
      await expect(page.getByRole('alertdialog')).toBeVisible();
      await check('sign-out dialog');
      // Both dialog actions stay reachable without two-dimensional scrolling.
      await expect(
        page.getByRole('alertdialog').getByRole('button', { name: 'Cerrar sesión' }),
      ).toBeInViewport();
      expect(failures).toEqual([]);
    });
  }

  test('text spacing overrides lose no content (1.4.12)', async ({ page }) => {
    const failures: string[] = [];
    const spacing = `* { line-height: 1.5 !important; letter-spacing: 0.12em !important; word-spacing: 0.16em !important; }
      p { margin-bottom: 2em !important; }`;
    const check = async (state: string) => {
      await page.addStyleTag({ content: spacing });
      const overflow = await horizontalOverflow(page);
      if (overflow.scrollWidth > overflow.innerWidth + 1 || overflow.culprits.length > 0) {
        failures.push(
          `${state}: scrollWidth ${overflow.scrollWidth} > ${overflow.innerWidth}; ${overflow.culprits.join(', ')}`,
        );
      }
      for (const clipped of await clippedText(page)) failures.push(`${state}: clipped ${clipped}`);
    };
    for (const path of AUTH_PATHS) {
      await page.goto(path);
      await expect(page.locator('h1')).toBeVisible();
      await check(path);
    }
    await signedIn(page, 'espacio');
    for (const path of APP_PATHS) {
      await page.goto(path);
      await expect(page.locator('main h1')).toBeVisible();
      await check(path);
    }
    await page.getByRole('button', { name: 'Cerrar sesión' }).click();
    await expect(page.getByRole('alertdialog')).toBeVisible();
    await check('sign-out dialog');
    expect(failures).toEqual([]);
  });

  test('prefers-reduced-motion stops animations and movement (2.3.3 / 2.2.2)', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const moving = async (): Promise<string[]> =>
      page.evaluate(() =>
        document
          .getAnimations()
          .filter((animation) => {
            const timing = animation.effect?.getComputedTiming();
            const duration = typeof timing?.duration === 'number' ? timing.duration : 0;
            return animation.playState === 'running' && duration > 20;
          })
          .map((animation) => {
            const target = (animation.effect as KeyframeEffect | null)?.target;
            const name =
              'animationName' in animation
                ? String((animation as CSSAnimation).animationName)
                : 'transitionProperty' in animation
                  ? `transition:${String((animation as CSSTransition).transitionProperty)}`
                  : 'animation';
            return `${name} on ${target?.tagName.toLowerCase() ?? '?'}.${String(target?.className ?? '').slice(0, 50)}`;
          })
          // Colour and opacity fades are not motion.
          .filter(
            (entry) =>
              !/transition:(color|background-color|border(-(top|right|bottom|left))?-color|opacity|box-shadow|outline-color|fill|stroke|text-decoration-color)/.test(
                entry,
              ),
          ),
      );
    const found: string[] = [];
    // A slow sign-in keeps the busy state (spinner) on screen long enough to measure it.
    const user = await apiUser('motion');
    await page.route('**/api/auth/local', async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 1_500));
      await route.continue();
    });
    await page.goto('/login/');
    await fillLogin(page, user.username, user.password);
    await page.getByRole('button', { name: 'Iniciar sesión' }).click();
    await page.waitForTimeout(400);
    found.push(...(await moving()).map((entry) => `login busy: ${entry}`));
    await expectInApp(page);
    await syncIndicator(page).click();
    found.push(...(await moving()).map((entry) => `sync panel opening: ${entry}`));
    await page.keyboard.press('Escape');
    await page.goto('/cuenta/');
    await page.getByRole('button', { name: 'Sincronizar ahora' }).click();
    found.push(...(await moving()).map((entry) => `toast: ${entry}`));
    await page.getByRole('button', { name: 'Cerrar sesión' }).click();
    found.push(...(await moving()).map((entry) => `dialog opening: ${entry}`));
    // The toast shown a moment ago is also an alertdialog (non modal): target the confirmation.
    await expect(
      page.getByRole('alertdialog').filter({ has: page.getByRole('button', { name: 'Cancelar' }) }),
    ).toBeVisible();
    expect(found).toEqual([]);
  });

  test('status is never conveyed by colour alone and headings are ordered (1.4.1, 1.3.1)', async ({
    page,
  }) => {
    await signedIn(page, 'estr');
    await expect(syncIndicator(page)).toContainText('Al día');
    for (const path of APP_PATHS) {
      await page.goto(path);
      await expect(page.locator('main h1')).toBeVisible();
      const levels = await page.evaluate(() =>
        Array.from(document.querySelectorAll('h1,h2,h3,h4,h5,h6'))
          .filter((el) => (el as HTMLElement).offsetParent !== null)
          .map((el) => Number(el.tagName[1])),
      );
      expect(levels[0], `${path} starts with h1`).toBe(1);
      levels.forEach((level, index) => {
        if (index > 0)
          expect(level - (levels[index - 1] ?? 1), `${path} heading jump`).toBeLessThanOrEqual(1);
      });
      // Landmarks: one main, one banner-level navigation visible.
      await expect(page.locator('main')).toHaveCount(1);
    }
  });
});
