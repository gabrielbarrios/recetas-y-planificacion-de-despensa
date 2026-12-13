import { unique } from '../support/ids';
import {
  apiCreateStore,
  apiUser,
  expect,
  expectInApp,
  h1,
  signIn,
  signedIn,
  test,
} from './support/app';
import {
  addNewOption,
  apiCreateRecipe,
  apiPut,
  apiUploadImage,
  card,
  cards,
  choose,
  deleteLocalRow,
  expectImageLoaded,
  expectServerRecipe,
  expectSynced,
  fillMinimalRecipe,
  fillRow,
  fixturePath,
  ingredientUid,
  mealType,
  nameField,
  row,
  saveButton,
  saveRecipe,
  serverChanges,
  stepField,
  unitUid,
} from './support/recipes';

test.describe('recipes against the real backend', () => {
  test('create a recipe with catalog and new entries, steps and a photo; it reaches the server whole', async ({
    page,
    browser,
  }) => {
    const user = await signedIn(page, 'rec');
    const id = unique();
    const name = `Quesadillas de flor ${id}`;
    const custom = `Flor criolla ${id}`;
    const store = `Mercado Juárez ${id}`;

    await page.goto('/recetas/');
    await expectInApp(page, 'Recetas');
    await expect(page.getByText('Tu recetario está vacío')).toBeVisible();
    await page.getByRole('link', { name: 'Nueva receta' }).click();
    await expect(h1(page, 'Nueva receta')).toBeVisible();

    await nameField(page).fill(name);
    await choose(page, /Tipos de comida/, 'Cena');
    await choose(page, /Tipos de comida/, 'Comida');
    await expect(mealType(page, 'Comida')).toBeChecked();
    await choose(page, 'Dificultad', 'Fácil');

    await fillRow(page, 1, {
      quantity: '2/4',
      unit: 'Kilogramo',
      ingredient: 'Jitomate',
      store,
      isNewStore: true,
    });
    await page.getByRole('button', { name: 'Agregar ingrediente' }).click();
    await fillRow(page, 2, {
      quantity: '6',
      unit: 'Pieza',
      ingredient: custom,
      isNewIngredient: true,
    });
    await expect(row(page, 2).getByText('Se guardará en tu catálogo')).toBeVisible();

    await stepField(page, 1).fill('Limpia la flor.');
    await page.getByRole('button', { name: 'Agregar paso' }).click();
    await stepField(page, 2).fill('Rellena las tortillas\ny dóralas.');

    await page.locator('input[type="file"]').first().setInputFiles(fixturePath('photo.jpg'));
    await expectImageLoaded(page.getByRole('img', { name }));

    const uid = await saveRecipe(page, name);
    await expect(page.getByText('Receta guardada')).toBeVisible();

    // Detail, read from the device.
    await expect(page.getByText('Privada', { exact: true })).toBeVisible();
    const lines = page.getByRole('region', { name: 'Ingredientes' }).getByRole('listitem');
    await expect(lines).toHaveCount(2);
    await expect(lines.nth(0)).toContainText('2/4 kilogramo');
    await expect(lines.nth(0)).toContainText('Jitomate');
    await expect(lines.nth(0)).toContainText(store);
    await expect(lines.nth(1)).toContainText('6 piezas');
    await expect(lines.nth(1)).toContainText(custom);
    const steps = page.getByRole('region', { name: 'Preparación' }).getByRole('listitem');
    await expect(steps).toHaveText([/Limpia la flor\./, /Rellena las tortillas\s+y dóralas\./]);
    await expectImageLoaded(page.getByRole('img', { name }));

    // The server got the store, the custom ingredient, the recipe and the photo.
    await expectSynced(page);
    await expect(page.getByText('Pendiente de sincronizar')).toHaveCount(0);
    await expect
      .poll(async () => (await expectServerRecipe(user, name)).image !== null, { timeout: 20_000 })
      .toBe(true);
    const saved = await expectServerRecipe(user, name);
    const changes = await serverChanges(user);
    const savedStore = changes.find((change) => change.entity === 'store');
    const savedIngredient = changes.find((change) => change.entity === 'ingredient');
    expect(savedStore?.record).toMatchObject({ name: store });
    expect(savedIngredient?.record).toMatchObject({ name: custom, scope: 'custom' });
    expect(saved).toMatchObject({
      uid,
      visibility: 'private',
      servings: 4,
      mealTypes: ['comida', 'cena'],
      difficulty: 'easy',
      cost: null,
      durationMinutes: null,
      steps: [{ text: 'Limpia la flor.' }, { text: 'Rellena las tortillas\ny dóralas.' }],
    });
    expect(saved.ingredients).toMatchObject([
      {
        ingredientUid: ingredientUid('Jitomate'),
        quantity: { num: 1, den: 2, text: '2/4' },
        unitUid: unitUid('Kilogramo'),
        storeUid: savedStore?.uid,
        storeName: store,
      },
      {
        ingredientUid: savedIngredient?.uid,
        ingredientName: custom,
        quantity: { num: 6, den: 1, text: '6' },
        unitUid: unitUid('Pieza'),
        storeUid: null,
      },
    ]);
    expect(saved.image).toMatchObject({ width: 800, height: 600 });

    // The list shows it.
    await page.getByRole('link', { name: 'Recetas', exact: true }).first().click();
    await expectInApp(page, 'Recetas');
    await expect(card(page, name)).toBeVisible();

    // A second device has no local copy of the photo: it must load it from the server.
    const context = await browser.newContext();
    const second = await context.newPage();
    await signIn(second, user);
    await expectInApp(second);
    await second.goto('/recetas/');
    await expectInApp(second, 'Recetas');
    await expect(card(second, name)).toBeVisible();
    const thumbnail = cards(second).locator('img');
    await expectImageLoaded(thumbnail);
    // From the server, or from the copy this device keeps for offline use (Phase 6).
    expect(await thumbnail.getAttribute('src')).toMatch(/^(https?:\/\/.+\/uploads\/|blob:)/);
    await card(second, name).click();
    await expect(h1(second, name)).toBeVisible();
    await expectImageLoaded(second.getByRole('img', { name }));
    await expect(second.getByRole('region', { name: 'Ingredientes' })).toContainText(custom);
    await expect(second.getByRole('region', { name: 'Ingredientes' })).toContainText(store);
    await context.close();
  });

  test('edit a recipe: fields, lines, steps and photo are replaced on the server', async ({
    page,
  }) => {
    const user = await apiUser('edit');
    const id = unique();
    const created = await apiCreateRecipe(user, { name: `Arroz rojo ${id}` });
    await apiUploadImage(user, created.uid, 'photo.png');
    await signIn(page, user);
    await expectInApp(page);

    await page.goto(`/recetas/ver/?id=${created.uid}`);
    await expect(h1(page, `Arroz rojo ${id}`)).toBeVisible();
    await expectImageLoaded(page.getByRole('img', { name: `Arroz rojo ${id}` }));
    await page.getByRole('link', { name: 'Editar' }).click();
    await expect(h1(page, 'Editar receta')).toBeVisible();

    // The form starts with what the server has.
    await expect(nameField(page)).toHaveValue(`Arroz rojo ${id}`);
    await expect(mealType(page, 'Comida')).toBeChecked();
    await expect(row(page, 1).getByLabel('Cantidad')).toHaveValue('2');
    await expect(row(page, 1).getByRole('combobox', { name: 'Unidad' })).toHaveValue('Pieza');
    await expect(row(page, 1).getByRole('combobox', { name: 'Ingrediente' })).toHaveValue(
      'Jitomate',
    );
    await expect(stepField(page, 2)).toHaveValue('Fríe el fideo.');

    const name = `Arroz a la mexicana ${id}`;
    await nameField(page).fill(name);
    await choose(page, 'Visibilidad', 'Pública');
    await choose(page, 'Costo', '$ Económico');
    await row(page, 1).getByLabel('Cantidad').fill('1 1/2');
    await page.getByRole('button', { name: 'Agregar ingrediente' }).click();
    await fillRow(page, 2, { quantity: '1', unit: 'Taza', ingredient: 'Arroz' });
    await page.getByRole('button', { name: 'Eliminar paso 1' }).click();
    await expect(stepField(page, 1)).toHaveValue('Fríe el fideo.');
    await page.getByRole('button', { name: 'Quitar', exact: true }).click();
    await expect(page.getByText('Foto quitada')).toBeVisible();

    await saveButton(page).click();
    await expect(h1(page, name)).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`/recetas/ver/\\?id=${created.uid}$`));
    await expect(page.getByText('Pública', { exact: true })).toBeVisible();
    await expect(page.getByRole('img', { name })).toHaveCount(0);

    await expectSynced(page);
    await expect
      .poll(async () => (await expectServerRecipe(user, name)).image, { timeout: 20_000 })
      .toBeNull();
    const saved = await expectServerRecipe(user, name);
    expect(saved).toMatchObject({
      uid: created.uid,
      visibility: 'public',
      cost: 'low',
      steps: [{ text: 'Fríe el fideo.' }],
      image: null,
    });
    expect(saved.version).toBeGreaterThan(created.version);
    expect(saved.ingredients).toMatchObject([
      { ingredientName: 'Jitomate', quantity: { num: 3, den: 2, text: '1 1/2' } },
      { ingredientName: 'Arroz', unitName: 'Taza', quantity: { num: 1, den: 1, text: '1' } },
    ]);
    // No leftovers: the edit did not create another recipe.
    expect((await serverChanges(user)).filter((change) => change.entity === 'recipe')).toHaveLength(
      1,
    );
  });

  test('delete a recipe from its detail screen', async ({ page }) => {
    const user = await apiUser('del');
    const name = `Para borrar ${unique()}`;
    const created = await apiCreateRecipe(user, { name });
    const kept = await apiCreateRecipe(user, { name: `Se queda ${unique()}` });
    await signIn(page, user);
    await expectInApp(page);

    await page.goto('/recetas/');
    await card(page, name).click();
    await expect(h1(page, name)).toBeVisible();
    await page.getByRole('button', { name: 'Eliminar' }).click();
    const dialog = page.getByRole('alertdialog', { name: `¿Eliminar «${name}»?` });
    await expect(dialog).toBeVisible();
    // Cancelling keeps it.
    await dialog.getByRole('button', { name: 'Cancelar' }).click();
    await expect(dialog).toBeHidden();
    await page.getByRole('button', { name: 'Eliminar' }).click();
    await dialog.getByRole('button', { name: 'Eliminar receta' }).click();

    await expect(page).toHaveURL(/\/recetas\/$/);
    await expect(page.getByText('Receta eliminada')).toBeVisible();
    await expect(card(page, kept.name)).toBeVisible();
    await expect(card(page, name)).toHaveCount(0);

    await expectSynced(page);
    await expect
      .poll(
        async () =>
          (await serverChanges(user)).find((change) => change.uid === created.uid)?.deletedAt ??
          null,
        { timeout: 20_000 },
      )
      .not.toBeNull();
    // Its address no longer shows it.
    await page.goto(`/recetas/ver/?id=${created.uid}`);
    await expect(page.getByText('Esta receta ya no está disponible')).toBeVisible();
  });

  test('list: recipes of the day, all of them, search by name and filters', async ({ page }) => {
    const user = await apiUser('list');
    const recipes: [string, Record<string, unknown>][] = [
      ['Pozole rojo', { mealTypes: ['comida'], difficulty: 'hard', durationMinutes: 180 }],
      ['Chilaquiles verdes', { mealTypes: ['desayuno'], difficulty: 'easy', cost: 'low' }],
      ['Enchiladas suizas', { mealTypes: ['comida', 'cena'], difficulty: 'medium' }],
      ['Sopa de lima', { mealTypes: ['comida'], servings: 8 }],
      ['Molletes', { mealTypes: ['desayuno', 'cena'], difficulty: 'easy', durationMinutes: 15 }],
      ['Agua de jamaica', { mealTypes: ['botana'], cost: 'low' }],
      ['Tacos de canasta', { mealTypes: ['almuerzo'], difficulty: 'hard' }],
      ['Flan napolitano', { mealTypes: ['postre'], difficulty: 'medium', durationMinutes: 60 }],
    ];
    for (const [name, overrides] of recipes) await apiCreateRecipe(user, { name, ...overrides });

    await signIn(page, user);
    await expectInApp(page);
    await page.goto('/recetas/');
    await expectInApp(page, 'Recetas');

    // More than six: a selection for today, and the whole list on demand.
    await expect(page.getByRole('heading', { name: 'Para hoy' })).toBeVisible();
    await expect(cards(page)).toHaveCount(6);
    await expect(page.getByText('6 de 8 recetas')).toBeVisible();
    await page.getByRole('button', { name: 'Ver todas' }).click();
    await expect(page.getByRole('heading', { name: 'Todas tus recetas' })).toBeVisible();
    await expect(cards(page)).toHaveCount(8);

    // Search ignores case and accents.
    const search = page.getByRole('searchbox', { name: /Buscar por nombre/ });
    await search.fill('POZOLÉ');
    await expect(page.getByRole('heading', { name: 'Resultados' })).toBeVisible();
    await expect(cards(page)).toHaveCount(1);
    await expect(card(page, 'Pozole rojo')).toBeVisible();
    await search.fill('de');
    await expect(cards(page)).toHaveCount(4);
    await search.fill('no existe tal receta');
    await expect(page.getByText('Ninguna receta coincide')).toBeVisible();
    await page.getByRole('button', { name: 'Limpiar filtros' }).last().click();
    await expect(search).toHaveValue('');
    // "Ver todas" is remembered: without filters the whole list is back.
    await expect(page.getByRole('heading', { name: 'Todas tus recetas' })).toBeVisible();
    await expect(cards(page)).toHaveCount(8);
    await page.getByRole('button', { name: 'Ver solo las de hoy' }).click();
    await expect(page.getByRole('heading', { name: 'Para hoy' })).toBeVisible();
    await expect(cards(page)).toHaveCount(6);

    // Filters dialog: every change applies at once.
    await page.getByRole('button', { name: 'Filtros', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Filtros' });
    await expect(dialog).toBeVisible();
    await choose(dialog, 'Tipo de comida', 'Desayuno');
    await choose(dialog, 'Dificultad', 'Fácil');
    await dialog.getByRole('button', { name: 'Ver recetas' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole('button', { name: 'Filtros · 2' })).toBeVisible();
    await expect(cards(page)).toHaveCount(2);
    await expect(card(page, 'Chilaquiles verdes')).toBeVisible();
    await expect(card(page, 'Molletes')).toBeVisible();

    // Removing one active filter widens the result.
    await page.getByRole('button', { name: 'Quitar filtro: Dificultad: fácil' }).click();
    await expect(cards(page)).toHaveCount(2);
    await page.getByRole('button', { name: /^Quitar filtro: Desayuno/ }).click();
    await expect(page.getByRole('heading', { name: 'Para hoy' })).toBeVisible();

    // Search and a filter combine.
    await search.fill('s');
    await page.getByRole('button', { name: 'Filtros', exact: true }).click();
    await choose(dialog, 'Tipo de comida', 'Cena');
    await dialog.getByRole('button', { name: 'Ver recetas' }).click();
    await expect(cards(page)).toHaveCount(2);
    await expect(card(page, 'Enchiladas suizas')).toBeVisible();
    await expect(card(page, 'Molletes')).toBeVisible();
  });

  test('a form with errors is not saved and says what to fix', async ({ page }) => {
    const user = await signedIn(page, 'inv');
    await page.goto('/recetas/nueva/');
    await expect(h1(page, 'Nueva receta')).toBeVisible();
    await saveButton(page).click();
    await expect(page.getByText(/^Revisa \d+ campos/)).toBeVisible();
    await expect(nameField(page)).toHaveAttribute('aria-invalid', 'true');
    await expect(nameField(page)).toBeFocused();
    await expect(page).toHaveURL(/\/recetas\/nueva\/$/);

    await row(page, 1).getByLabel('Cantidad').fill('un poco');
    await row(page, 1).getByLabel('Cantidad').blur();
    await expect(row(page, 1).getByLabel('Cantidad')).toHaveAttribute('aria-invalid', 'true');

    // Once fixed it saves.
    const name = `Corregida ${unique()}`;
    await fillMinimalRecipe(page, name);
    await saveRecipe(page, name);
    await expectSynced(page);
    await expectServerRecipe(user, name);
  });

  test('custom ingredient and unit created on another device are reused, not duplicated (409 DUPLICATE)', async ({
    page,
    context,
  }) => {
    const user = await signedIn(page, 'dup');
    const id = unique();
    const ingredient = `Hoja santa ${id}`;
    const unit = `Manojito ${id}`;
    await page.goto('/recetas/nueva/');
    await expect(h1(page, 'Nueva receta')).toBeVisible();
    await expectSynced(page);

    // While this device is offline, another one creates the same two names.
    await context.setOffline(true);
    const existingIngredient = await apiPut<{ uid: string }>(user, 'ingredients', {
      name: ingredient,
    });
    const existingUnit = await apiPut<{ uid: string }>(user, 'units', { name: unit });

    const name = `Tamales de hoja santa ${id}`;
    await nameField(page).fill(name);
    await choose(page, /Tipos de comida/, 'Cena');
    await row(page, 1).getByLabel('Cantidad').fill('3');
    await addNewOption(row(page, 1).getByRole('combobox', { name: 'Unidad' }), unit);
    await addNewOption(row(page, 1).getByRole('combobox', { name: 'Ingrediente' }), ingredient);
    await stepField(page, 1).fill('Envuelve y cuece al vapor.');
    await saveRecipe(page, name);

    await context.setOffline(false);
    await expectSynced(page);
    const saved = await expectServerRecipe(user, name);
    expect(saved.ingredients).toMatchObject([
      {
        ingredientUid: existingIngredient.uid,
        unitUid: existingUnit.uid,
        quantity: { num: 3, den: 1, text: '3' },
      },
    ]);
    // Exactly one of each on the server, and nothing left to fix on the device.
    const live = (await serverChanges(user)).filter((change) => change.record !== null);
    expect(live.map((change) => change.entity).sort()).toEqual(['ingredient', 'recipe', 'unit']);
    await expect(page.getByText('Pendiente de sincronizar')).toHaveCount(0);
    await expect(page.getByText('No pudimos enviar esta receta')).toHaveCount(0);
    await expect(page.getByRole('region', { name: 'Ingredientes' })).toContainText(ingredient);
  });

  test('a name the server already has as global is not created: the recipe ends up pointing at the global entry (meta.resolvedTo)', async ({
    page,
  }) => {
    const user = await signedIn(page, 'glob');
    const database = `despensa-${user.id}`;
    await page.goto('/recetas/nueva/');
    await expect(h1(page, 'Nueva receta')).toBeVisible();
    await expectSynced(page);

    // A device whose catalog is older than the server's: it does not know
    // these two global entries yet (as after a promotion by moderation).
    await deleteLocalRow(page, database, 'ingredients', ingredientUid('Chayote'));
    await deleteLocalRow(page, database, 'units', unitUid('Manojo'));
    await page.reload();
    await expect(h1(page, 'Nueva receta')).toBeVisible();

    const name = `Chayotes al vapor ${unique()}`;
    await nameField(page).fill(name);
    await choose(page, /Tipos de comida/, 'Comida');
    await row(page, 1).getByLabel('Cantidad').fill('2');
    await addNewOption(row(page, 1).getByRole('combobox', { name: 'Unidad' }), 'manojos');
    await addNewOption(row(page, 1).getByRole('combobox', { name: 'Ingrediente' }), 'chayote');
    await stepField(page, 1).fill('Cuece al vapor.');
    await saveRecipe(page, name);

    await expectSynced(page);
    const saved = await expectServerRecipe(user, name);
    expect(saved.ingredients).toMatchObject([
      {
        ingredientUid: ingredientUid('Chayote'),
        ingredientName: 'Chayote',
        unitUid: unitUid('Manojo'),
        unitName: 'Manojo',
      },
    ]);
    // Nothing custom was created, and the device shows the global names.
    expect((await serverChanges(user)).map((change) => change.entity)).toEqual(['recipe']);
    const line = page.getByRole('region', { name: 'Ingredientes' }).getByRole('listitem');
    await expect(line).toContainText('2 manojos');
    await expect(line).toContainText('Chayote');
    await expect(page.getByText('Pendiente de sincronizar')).toHaveCount(0);
    await expect(page.getByText('No pudimos enviar esta receta')).toHaveCount(0);
  });

  // BUG-017: a store typed in the recipe form while offline, whose name another
  // device already created, is refused with 409 DUPLICATE. The device must
  // replace its copy by the existing store and send the recipe pointing at it.
  test('BUG-017: a store created on another device with the same name is reused, not duplicated', async ({
    page,
    context,
  }) => {
    const user = await signedIn(page, 'dupst');
    const id = unique();
    const store = `Tianguis ${id}`;
    await page.goto('/recetas/nueva/');
    await expect(h1(page, 'Nueva receta')).toBeVisible();
    await expectSynced(page);

    await context.setOffline(true);
    const existingStore = await apiCreateStore(user, store);

    const name = `Tlacoyos ${id}`;
    await nameField(page).fill(name);
    await choose(page, /Tipos de comida/, 'Cena');
    await fillRow(page, 1, {
      quantity: '3',
      unit: 'Pieza',
      ingredient: 'Jitomate',
      store,
      isNewStore: true,
    });
    await stepField(page, 1).fill('Cuece en el comal.');
    await saveRecipe(page, name);

    await context.setOffline(false);
    await expectSynced(page);
    const saved = await expectServerRecipe(user, name);
    expect(saved.ingredients).toMatchObject([{ storeUid: existingStore, storeName: store }]);
  });

  test('a recipe edited on two devices: the server version wins and the device says so', async ({
    page,
    context,
  }) => {
    const user = await apiUser('conf');
    const id = unique();
    const created = await apiCreateRecipe(user, { name: `Original ${id}` });
    await signIn(page, user);
    await expectInApp(page);
    await page.goto(`/recetas/editar/?id=${created.uid}`);
    await expect(h1(page, 'Editar receta')).toBeVisible();
    await expectSynced(page);

    await context.setOffline(true);
    await apiPut(
      user,
      'recipes',
      {
        name: `Desde el otro dispositivo ${id}`,
        servings: 2,
        mealTypes: ['cena'],
        ingredients: created.ingredients.map((item) => ({
          ingredientUid: item.ingredientUid,
          unitUid: item.unitUid,
          quantity: item.quantity,
        })),
        steps: created.steps,
      },
      { uid: created.uid, baseVersion: 1 },
    );
    await nameField(page).fill(`Desde este dispositivo ${id}`);
    await saveButton(page).click();
    await expect(h1(page, `Desde este dispositivo ${id}`)).toBeVisible();

    await context.setOffline(false);
    // The collision is reported; nothing is silently overwritten on the server.
    await expect(page.getByText('Esta receta cambió en otro dispositivo')).toBeVisible({
      timeout: 20_000,
    });
    const server = (await serverChanges(user)).find((change) => change.uid === created.uid);
    expect(server?.record).toMatchObject({ name: `Desde el otro dispositivo ${id}`, version: 2 });
  });
});
