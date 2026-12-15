/**
 * Phase 3 main flow against the real backend (TASKS 3.10), updated for copies
 * (TASKS N.6): publish, find in Buscar, save an editable copy credited to the
 * author, read it offline, and keep it when the owner makes the original
 * private. Functional: runs on the desktop project only.
 */
import type { Page } from '@playwright/test';
import { unique } from '../support/ids';
import { apiUser, expect, expectInApp, h1, signIn, test } from './support/app';
import {
  apiCreateRecipe,
  card,
  cards,
  choose,
  expectSynced,
  fillMinimalRecipe,
  saveButton,
  saveRecipe,
} from './support/recipes';

const searchBox = (page: Page) => page.getByRole('searchbox', { name: /Buscar por nombre/ });

test.describe('public recipes: search and save a copy', () => {
  test('a recipe published by one user is found and copied by another, who keeps it', async ({
    page,
    context,
  }) => {
    const author = await apiUser('autor');
    const reader = await apiUser('lector');
    const id = unique();
    const name = `Pozole público ${id}`;
    const hidden = `Pozole privado ${id}`;

    // The author publishes from the form; a private twin must never surface.
    await signIn(page, author);
    await expectInApp(page);
    await apiCreateRecipe(author, { name: hidden });
    await page.goto('/recetas/nueva/');
    await expect(h1(page, 'Nueva receta')).toBeVisible();
    await fillMinimalRecipe(page, name);
    await choose(page, 'Visibilidad', 'Pública');
    const recipeUid = await saveRecipe(page, name);
    await expectSynced(page);

    // The reader, in a clean browser profile.
    const readerContext = await context.browser()!.newContext();
    const second = await readerContext.newPage();
    try {
      await signIn(second, reader);
      await expectInApp(second);
      await second.goto('/buscar/');
      await expect(h1(second, 'Buscar')).toBeVisible();
      // Accents and case do not matter.
      await searchBox(second).fill(`POZOLE PUBLICO ${id}`);
      await expect(cards(second)).toHaveCount(1);
      await searchBox(second).fill(id);
      await expect(card(second, new RegExp(name))).toBeVisible();
      await expect(second.getByText(hidden)).toHaveCount(0);

      // Public detail: author, no owner actions.
      await card(second, new RegExp(name)).click();
      await expect(h1(second, name)).toBeVisible();
      await expect(second.getByText(`De ${author.username}`)).toBeVisible();
      await expect(second.getByRole('link', { name: /Editar/ })).toHaveCount(0);
      await expect(second.getByRole('button', { name: /Eliminar/ })).toHaveCount(0);

      // Saving makes the reader's own editable copy, credited to the author.
      await second.getByRole('button', { name: 'Guardar receta' }).click();
      await expect(second.getByText('Guardaste una copia en tus recetas')).toBeVisible();
      const myCopy = second.getByRole('link', { name: 'Ver mi copia' });
      await expect(myCopy).toBeFocused();
      await expectSynced(second);
      await myCopy.click();
      await expect(h1(second, name)).toBeVisible();
      await expect(second.getByText(`Receta de @${author.username}`)).toBeVisible();
      await expect(second.getByRole('link', { name: 'Ver receta original' })).toBeVisible();
      await expect(second.getByRole('link', { name: /Editar/ })).toBeVisible();
      const copyUid = new URL(second.url()).searchParams.get('id');
      expect(copyUid).toBeTruthy();
      expect(copyUid).not.toBe(recipeUid);

      // It lives in Recetas, and opens without connection.
      await second.goto('/recetas/');
      await expectInApp(second, 'Recetas');
      await expect(card(second, new RegExp(name))).toBeVisible();
      await readerContext.setOffline(true);
      await card(second, new RegExp(name)).click();
      await expect(h1(second, name)).toBeVisible();
      await expect(second.getByText('Mezcla todo y sirve.')).toBeVisible();
      await readerContext.setOffline(false);

      // The author makes it private: the warning says copies are kept.
      await page.goto(`/recetas/editar/?id=${recipeUid}`);
      await expect(h1(page, 'Editar receta')).toBeVisible();
      await choose(page, 'Visibilidad', 'Privada');
      await saveButton(page).click();
      const warning = page.getByRole('alertdialog', {
        name: new RegExp(`¿Hacer privada «${name}»`),
      });
      await expect(warning).toBeVisible();
      await expect(warning).toContainText('Quienes guardaron una copia la conservan');
      await warning.getByRole('button', { name: 'Hacer privada y guardar' }).click();
      await expect(h1(page, name)).toBeVisible();
      await expectSynced(page);

      // The reader keeps the copy with all its content.
      await second.goto('/recetas/');
      await expectInApp(second, 'Recetas');
      await searchBox(second).fill(id);
      await card(second, new RegExp(name)).click();
      await expect(h1(second, name)).toBeVisible();
      await expect(second.getByText('Mezcla todo y sirve.')).toBeVisible();

      // And Buscar no longer offers the original.
      await second.goto('/buscar/');
      await expect(h1(second, 'Buscar')).toBeVisible();
      await searchBox(second).fill(id);
      await expect(second.getByText('No hay recetas con esos filtros')).toBeVisible();
    } finally {
      await readerContext.close();
    }
  });

  test('own recipes are marked in Buscar and cannot be saved; more results load on demand', async ({
    page,
  }) => {
    const author = await apiUser('muchas');
    const id = unique();
    // 20 public recipes: one page of 18 plus two.
    for (let index = 1; index <= 20; index += 1) {
      await apiCreateRecipe(author, {
        name: `Tamal ${id} ${String(index).padStart(2, '0')}`,
        visibility: 'public',
      });
    }
    await signIn(page, author);
    await expectInApp(page);
    await page.goto('/buscar/');
    await expect(h1(page, 'Buscar')).toBeVisible();
    // The unfiltered selection can look the same (18 cards of 20): wait for
    // the answer to this search before counting.
    const answered = page.waitForResponse((response) => response.url().includes(`+${id}`));
    await searchBox(page).fill(`tamal ${id}`);
    await answered;
    await expect(page.getByText('Mostrando 18 de 20 recetas')).toBeVisible();
    await expect(cards(page)).toHaveCount(18);
    await expect(cards(page).first()).toContainText('Tuya');

    await page.getByRole('button', { name: 'Cargar más recetas' }).click();
    await expect(cards(page)).toHaveCount(20);
    // Focus lands on the first card that was added, not back at the top.
    await expect(cards(page).nth(18).getByRole('link')).toBeFocused();
    await expect(page.getByRole('button', { name: 'Cargar más recetas' })).toHaveCount(0);

    await cards(page).first().getByRole('link').click();
    await expect(page.getByRole('button', { name: 'Guardar receta' })).toHaveCount(0);
  });
});
