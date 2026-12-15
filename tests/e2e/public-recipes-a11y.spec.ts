/**
 * Accessibility of the Phase 3 screens (TASKS 3.10): axe on Buscar and the
 * public detail, the keyboard path search → open → save, and 375 px.
 * Runs on the desktop and mobile projects.
 */
import { unique } from '../support/ids';
import {
  apiUser,
  expect,
  expectInApp,
  expectNoAxeViolations,
  h1,
  signIn,
  test,
} from './support/app';
import { apiCreateRecipe, card, cards, expectNoHorizontalOverflow } from './support/recipes';

const LONG = 'con un nombre muy largo para ver cómo se acomoda en la tarjeta y en el encabezado';

test.describe('axe and keyboard: Buscar and public recipes', () => {
  test('Buscar and the public detail have no violations; search, open and save by keyboard', async ({
    page,
  }) => {
    const author = await apiUser('axeaut');
    const reader = await apiUser('axelec');
    const id = unique();
    const name = `Birria ${id} ${LONG}`;
    await apiCreateRecipe(author, { name, visibility: 'public', durationMinutes: 90 });

    await signIn(page, reader);
    await expectInApp(page);
    await page.goto('/buscar/');
    await expect(h1(page, 'Buscar')).toBeVisible();
    await expectNoAxeViolations(page, 'search, initial');

    const box = page.getByRole('searchbox', { name: /Buscar por nombre/ });
    await box.focus();
    await page.keyboard.type(`zz-nada-${id}`);
    await expect(page.getByText('No hay recetas con esos filtros')).toBeVisible();
    await expectNoAxeViolations(page, 'search, no results');

    await box.fill('');
    await box.focus();
    await page.keyboard.type(`birria ${id}`);
    await expect(cards(page)).toHaveCount(1);
    await expectNoAxeViolations(page, 'search, results');

    await page.getByRole('button', { name: 'Filtros', exact: true }).click();
    await expect(page.getByRole('dialog', { name: 'Filtros' })).toBeVisible();
    await expectNoAxeViolations(page, 'search, filters dialog');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: 'Filtros' })).toBeHidden();

    // Keyboard only from here: reach the card, open it, save it.
    await card(page, new RegExp(`Birria ${id}`)).focus();
    await page.keyboard.press('Enter');
    await expect(h1(page, name)).toBeVisible();
    await expectNoAxeViolations(page, 'public detail, not saved');
    const save = page.getByRole('button', { name: 'Guardar receta' });
    await save.focus();
    await page.keyboard.press('Enter');
    // Focus follows to the link to the new copy.
    const myCopy = page.getByRole('link', { name: 'Ver mi copia' });
    await expect(myCopy).toBeFocused();
    await expectNoAxeViolations(page, 'public detail, saved');
    await page.keyboard.press('Enter');
    await expect(h1(page, name)).toBeVisible();
    await expectNoAxeViolations(page, 'own copy, credited to the author');

    await page.goto('/recetas/');
    await expectInApp(page, 'Recetas');
    await expect(card(page, new RegExp(`Birria ${id}`))).toBeVisible();
    await expectNoAxeViolations(page, 'recipes, with a copy');
  });

  test('375 px: Buscar and the public detail do not scroll sideways', async ({ page }) => {
    const author = await apiUser('anchoaut');
    const reader = await apiUser('ancholec');
    const id = unique();
    const name = `Cochinita ${id} ${LONG}`;
    await apiCreateRecipe(author, { name, visibility: 'public' });

    await page.setViewportSize({ width: 375, height: 800 });
    await signIn(page, reader);
    await expectInApp(page);
    await page.goto('/buscar/');
    await expect(h1(page, 'Buscar')).toBeVisible();
    await expectNoHorizontalOverflow(page, 'search, initial');
    await page.getByRole('searchbox', { name: /Buscar por nombre/ }).fill(`cochinita ${id}`);
    await expect(cards(page)).toHaveCount(1);
    await expectNoHorizontalOverflow(page, 'search, results');
    await card(page, new RegExp(`Cochinita ${id}`)).click();
    await expect(h1(page, name)).toBeVisible();
    await expectNoHorizontalOverflow(page, 'public detail');
  });
});
