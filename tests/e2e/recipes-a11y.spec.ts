import AxeBuilder from '@axe-core/playwright';
import type { Locator } from '@playwright/test';
import { unique } from '../support/ids';
import {
  signOut,
  apiCreateStore,
  apiUser,
  expect,
  expectInApp,
  expectNoAxeViolations,
  h1,
  signIn,
  signedIn,
  test,
} from './support/app';
import {
  apiCreateRecipe,
  apiUploadImage,
  card,
  cards,
  expectNoHorizontalOverflow,
  expectServerRecipe,
  expectSynced,
  mealType,
  nameField,
  row,
  saveButton,
  stepField,
} from './support/recipes';

const LONG_NAME =
  'Chiles en nogada con granada, perejil y una nogada espesa de nuez de Castilla recién pelada';

async function seededUser(prefix: string) {
  const user = await apiUser(prefix);
  await apiCreateStore(user, 'Mercado de San Juan de los Lagos y sus alrededores');
  const recipe = await apiCreateRecipe(user, {
    name: LONG_NAME,
    visibility: 'public',
    durationMinutes: 95,
    difficulty: 'hard',
    cost: 'high',
    mealTypes: ['comida', 'cena', 'colacion'],
    steps: [
      { text: 'Asa, pela y desvena los chiles sin romperlos.' },
      { text: `Prepara el relleno.\n${'Sofríe y sazona con paciencia. '.repeat(12)}` },
    ],
  });
  await apiUploadImage(user, recipe.uid, 'photo.jpg');
  await apiCreateRecipe(user, { name: 'Agua de horchata' });
  return { user, recipe };
}

// axe-core, WCAG 2.0/2.1/2.2 A and AA, on the desktop and mobile projects.
test.describe('axe: recipes and stores', () => {
  test('/recetas/: empty, with recipes, searching, no results and the filters dialog', async ({
    page,
  }) => {
    await signedIn(page, 'axerec');
    await page.goto('/recetas/');
    await expectInApp(page, 'Recetas');
    await expect(page.getByText('Tu recetario está vacío')).toBeVisible();
    await expectNoAxeViolations(page, 'recipes, empty');

    const { user } = await seededUser('axelist');
    // signOut waits for the login screen: signing in before the session is
    // gone would land back in the app.
    await signOut(page);
    await signIn(page, user);
    await expectInApp(page);
    await page.goto('/recetas/');
    await expectInApp(page, 'Recetas');
    await expect(cards(page)).toHaveCount(2);
    await expectNoAxeViolations(page, 'recipes, with cards (photo and color)');

    await page.getByRole('searchbox', { name: /Buscar por nombre/ }).fill('zzz');
    await expect(page.getByText('Ninguna receta coincide')).toBeVisible();
    await expectNoAxeViolations(page, 'recipes, no results');
    await page.getByRole('searchbox', { name: /Buscar por nombre/ }).fill('');

    await page.getByRole('button', { name: 'Filtros', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Filtros' });
    await expect(dialog).toBeVisible();
    await dialog.getByText('Cena', { exact: true }).click();
    await expectNoAxeViolations(page, 'recipes, filters dialog');
    await dialog.getByRole('button', { name: 'Ver recetas' }).click();
    await expect(page.getByRole('list', { name: 'Filtros activos' })).toBeVisible();
    // The dialog fades out: scanning mid-animation reports its text as low contrast.
    await expect(dialog).toBeHidden();
    await expectNoAxeViolations(page, 'recipes, with an active filter');
  });

  test('/recetas/nueva/: pristine, open combobox, new value, errors', async ({ page }) => {
    await signedIn(page, 'axenew');
    await page.goto('/recetas/nueva/');
    await expect(h1(page, 'Nueva receta')).toBeVisible();
    await expect(mealType(page, 'Comida')).toBeAttached();
    await expectNoAxeViolations(page, 'new recipe, pristine');

    const ingredient = row(page, 1).getByRole('combobox', { name: 'Ingrediente' });
    await ingredient.fill('toma');
    await expect(page.getByRole('option', { name: 'Jitomate', exact: true })).toBeVisible();
    await expectNoAxeViolations(page, 'new recipe, combobox open');
    await ingredient.fill('Algo que no existe');
    await page.getByRole('option', { name: 'Agregar «Algo que no existe»' }).click();
    await expectNoAxeViolations(page, 'new recipe, new catalog value');

    await page.getByRole('button', { name: 'Agregar ingrediente' }).click();
    await page.getByRole('button', { name: 'Agregar paso' }).click();
    await row(page, 2).getByLabel('Cantidad').fill('mucho');
    await saveButton(page).click();
    await expect(page.getByText(/^Revisa \d+ campos/)).toBeVisible();
    await expectNoAxeViolations(page, 'new recipe, with errors');

    await nameField(page).fill('Con cambios');
    await page.getByRole('button', { name: 'Cancelar' }).click();
    await expect(page.getByText('Perderás los cambios de esta receta.')).toBeVisible();
    await expectNoAxeViolations(page, 'new recipe, unsaved changes dialog');
  });

  test('/recetas/ver/ and /recetas/editar/: detail, delete dialog, edit form, not found', async ({
    page,
  }) => {
    const { user, recipe } = await seededUser('axever');
    await signIn(page, user);
    await expectInApp(page);

    await page.goto(`/recetas/ver/?id=${recipe.uid}`);
    await expect(h1(page, LONG_NAME)).toBeVisible();
    await expect(page.getByRole('img', { name: LONG_NAME })).toBeVisible();
    await expectNoAxeViolations(page, 'recipe detail');
    await page.getByRole('button', { name: 'Eliminar' }).click();
    await expect(page.getByRole('alertdialog')).toBeVisible();
    await expectNoAxeViolations(page, 'recipe detail, delete dialog');
    await page.getByRole('alertdialog').getByRole('button', { name: 'Cancelar' }).click();

    await page.goto(`/recetas/editar/?id=${recipe.uid}`);
    await expect(h1(page, 'Editar receta')).toBeVisible();
    await expect(nameField(page)).toHaveValue(LONG_NAME);
    await expectNoAxeViolations(page, 'edit recipe');
    await page.getByText('Privada', { exact: true }).click();
    await expect(page.getByText('Dejará de ser pública')).toBeVisible();
    await expectNoAxeViolations(page, 'edit recipe, visibility warning');

    await page.goto('/recetas/ver/?id=00000000-0000-4000-8000-000000000000');
    await expect(page.getByText('Esta receta ya no está disponible')).toBeVisible();
    await expectNoAxeViolations(page, 'recipe not found');
  });

  test('Cuenta: stores list, error, rename dialog and delete dialog', async ({ page }) => {
    const { user } = await seededUser('axesto');
    await signIn(page, user);
    await expectInApp(page);
    await page.goto('/cuenta/');
    await expectInApp(page, 'Cuenta');
    const section = page.getByRole('region', { name: 'Mis tiendas' });
    await expect(section.getByRole('listitem')).toHaveCount(1);
    await expectNoAxeViolations(page, 'account with stores');

    await section.getByRole('button', { name: 'Agregar tienda' }).click();
    await expect(section.getByRole('textbox', { name: 'Nueva tienda' })).toHaveAttribute(
      'aria-invalid',
      'true',
    );
    await expectNoAxeViolations(page, 'account, store error');

    await section.getByRole('button', { name: /^Cambiar el nombre de/ }).click();
    await expect(page.getByRole('dialog', { name: 'Cambiar nombre de la tienda' })).toBeVisible();
    await expectNoAxeViolations(page, 'account, rename store dialog');
    await page.getByRole('dialog').getByRole('button', { name: 'Cancelar' }).click();

    await section.getByRole('button', { name: /^Eliminar Mercado/ }).click();
    await expect(page.getByRole('alertdialog')).toBeVisible();
    await expectNoAxeViolations(page, 'account, delete store dialog');
  });

  // Known finding to confirm or refute: axe `role-img-alt` on a `div[role=img]`
  // inside React Aria's live announcer after a toast. expectNoAxeViolations
  // excludes `[data-live-announcer]` because of it; this test scans without
  // that exclusion, repeatedly, from the moment the toast shows until well
  // after it closed (the announcer keeps its node for about 7 s).
  test('known finding: a toast leaves no axe violation in the live announcer of React Aria', async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await signedIn(page, 'axetoast');

    const scan = async () =>
      (
        await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22a', 'wcag22aa'])
          .analyze()
      ).violations.map((violation) => ({
        rule: violation.id,
        nodes: violation.nodes.map((node) => node.target.join(' ')),
      }));
    /** Scans every 2 s for `seconds` and returns everything found, with the moment it was seen. */
    const watch = async (seconds: number) => {
      const found: { at: number; rule: string; nodes: string[] }[] = [];
      const startedAt = Date.now();
      while (Date.now() - startedAt < seconds * 1000) {
        const at = Math.round((Date.now() - startedAt) / 1000);
        for (const violation of await scan()) found.push({ at, ...violation });
        await page.waitForTimeout(2_000);
      }
      return found;
    };

    // A plain toast.
    await page.goto('/cuenta/');
    await expectInApp(page, 'Cuenta');
    const input = page.getByRole('textbox', { name: 'Nueva tienda' });
    await input.fill(`Con aviso ${unique()}`);
    await input.press('Enter');
    await expect(page.getByText(/^Tienda «.+» agregada$/)).toBeVisible();
    expect(await watch(16), 'during and after a plain toast').toEqual([]);

    // A toast with an action ("Deshacer").
    await page.goto('/recetas/nueva/');
    await expect(h1(page, 'Nueva receta')).toBeVisible();
    await page.getByRole('button', { name: 'Agregar paso' }).click();
    await page.getByRole('button', { name: 'Eliminar paso 2' }).click();
    await expect(page.getByText('Paso eliminado')).toBeVisible();
    expect(await watch(16), 'during and after a toast with an action').toEqual([]);
  });
});

test.describe('keyboard only', () => {
  test('a recipe can be created without a pointer', async ({ page }) => {
    const user = await signedIn(page, 'kbd');
    await page.goto('/recetas/nueva/');
    await expect(h1(page, 'Nueva receta')).toBeVisible();
    await expect(mealType(page, 'Comida')).toBeAttached();
    const name = `Solo teclado ${unique()}`;
    const custom = `Epazote morado ${unique()}`;

    /** Tabs forward until the wanted element has focus. */
    const tabTo = async (target: Locator, limit = 40) => {
      for (let presses = 0; presses < limit; presses += 1) {
        if (await target.evaluate((node) => node === document.activeElement)) return;
        await page.keyboard.press('Tab');
      }
      await expect(target, 'reachable with Tab').toBeFocused();
    };

    await nameField(page).focus();
    await page.keyboard.type(name);

    // Meal types: checkboxes toggled with Space.
    await tabTo(mealType(page, 'Desayuno'));
    await page.keyboard.press('Space');
    await tabTo(mealType(page, 'Cena'));
    await page.keyboard.press('Space');
    await expect(mealType(page, 'Desayuno')).toBeChecked();
    await expect(mealType(page, 'Cena')).toBeChecked();

    // Line 1: quantity, unit from the list with the arrows, ingredient by typing + Enter.
    await tabTo(row(page, 1).getByLabel('Cantidad'));
    await page.keyboard.type('1 1/2');
    await tabTo(row(page, 1).getByRole('combobox', { name: 'Unidad' }));
    await page.keyboard.type('taz');
    await page.keyboard.press('ArrowDown');
    await expect(row(page, 1).getByRole('combobox', { name: 'Unidad' })).toHaveAttribute(
      'aria-activedescendant',
      /.+/,
    );
    await page.keyboard.press('Enter');
    await expect(row(page, 1).getByRole('combobox', { name: 'Unidad' })).toHaveValue('Taza');
    await tabTo(row(page, 1).getByRole('combobox', { name: 'Ingrediente' }));
    await page.keyboard.type('arroz');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await expect(row(page, 1).getByRole('combobox', { name: 'Ingrediente' })).toHaveValue('Arroz');

    // Line 2, added with the button: focus lands on its quantity.
    await tabTo(page.getByRole('button', { name: 'Agregar ingrediente' }));
    await page.keyboard.press('Enter');
    await expect(row(page, 2).getByLabel('Cantidad')).toBeFocused();
    await page.keyboard.type('3');
    await tabTo(row(page, 2).getByRole('combobox', { name: 'Unidad' }));
    await page.keyboard.type('pza');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await expect(row(page, 2).getByRole('combobox', { name: 'Unidad' })).toHaveValue('Pieza');
    await tabTo(row(page, 2).getByRole('combobox', { name: 'Ingrediente' }));
    await page.keyboard.type(custom);
    // Nothing highlighted: Enter accepts the text as a new ingredient.
    await page.keyboard.press('Enter');
    await expect(row(page, 2).getByText('Se guardará en tu catálogo')).toBeVisible();

    await tabTo(stepField(page, 1));
    await page.keyboard.type('Lava el arroz.');
    await tabTo(page.getByRole('button', { name: 'Agregar paso' }));
    await page.keyboard.press('Enter');
    await expect(stepField(page, 2)).toBeFocused();
    await page.keyboard.type('Cuécelo tapado.');

    await tabTo(saveButton(page));
    await page.keyboard.press('Enter');
    await expect(h1(page, name)).toBeVisible();
    await expect(page).toHaveURL(/\/recetas\/ver\/\?id=/);

    await expectSynced(page);
    const saved = await expectServerRecipe(user, name);
    expect(saved.mealTypes).toEqual(['desayuno', 'cena']);
    expect(saved.ingredients).toMatchObject([
      { ingredientName: 'Arroz', unitName: 'Taza', quantity: { num: 3, den: 2, text: '1 1/2' } },
      { ingredientName: custom, unitName: 'Pieza', quantity: { num: 3, den: 1, text: '3' } },
    ]);
    expect(saved.steps).toEqual([{ text: 'Lava el arroz.' }, { text: 'Cuécelo tapado.' }]);
  });
});

test.describe('375 px wide', () => {
  test.use({ viewport: { width: 375, height: 740 } });

  test('no screen of recipes or stores scrolls sideways', async ({ page }) => {
    const { user, recipe } = await seededUser('narrow');
    await signIn(page, user);
    await expectInApp(page);

    await page.goto('/recetas/');
    await expectInApp(page, 'Recetas');
    await expect(card(page, LONG_NAME)).toBeVisible();
    await expectNoHorizontalOverflow(page, '/recetas/');
    await page.getByRole('button', { name: 'Filtros', exact: true }).click();
    await expect(page.getByRole('dialog', { name: 'Filtros' })).toBeVisible();
    await expectNoHorizontalOverflow(page, '/recetas/ filters dialog');
    await page.keyboard.press('Escape');

    await page.goto(`/recetas/ver/?id=${recipe.uid}`);
    await expect(h1(page, LONG_NAME)).toBeVisible();
    await expectNoHorizontalOverflow(page, '/recetas/ver/');

    await page.goto(`/recetas/editar/?id=${recipe.uid}`);
    await expect(h1(page, 'Editar receta')).toBeVisible();
    await expect(nameField(page)).toHaveValue(LONG_NAME);
    await expectNoHorizontalOverflow(page, '/recetas/editar/');

    await page.goto('/recetas/nueva/');
    await expect(h1(page, 'Nueva receta')).toBeVisible();
    const ingredient = row(page, 1).getByRole('combobox', { name: 'Ingrediente' });
    await ingredient.fill('a');
    await expect(page.getByRole('option').first()).toBeVisible();
    await expectNoHorizontalOverflow(page, '/recetas/nueva/ with the combobox open');
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Agregar ingrediente' }).click();
    await saveButton(page).click();
    await expect(page.getByText(/^Revisa \d+ campos/)).toBeVisible();
    await expectNoHorizontalOverflow(page, '/recetas/nueva/ with errors');

    await page.goto('/cuenta/');
    await expectInApp(page, 'Cuenta');
    await expect(page.getByRole('list', { name: 'Tiendas' })).toBeVisible();
    await expectNoHorizontalOverflow(page, '/cuenta/');
  });
});
