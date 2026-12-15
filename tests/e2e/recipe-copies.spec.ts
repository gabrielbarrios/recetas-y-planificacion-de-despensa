/**
 * Saving someone else's recipe makes an editable copy (TASKS N.6): the copy
 * leaves out "Dónde comprar", keeps who wrote it, and editing it or the
 * original never touches the other. Functional: runs on the desktop project only.
 */
import { unique } from '../support/ids';
import { apiCreateStore, apiUser, expect, expectInApp, h1, signIn, test } from './support/app';
import {
  apiCreateRecipe,
  apiDelete,
  expectSynced,
  ingredientUid,
  nameField,
  row,
  serverRecipes,
  unitUid,
} from './support/recipes';

test.describe('recipe copies', () => {
  test('the copy has no stores, credits the author and is edited independently', async ({
    page,
  }) => {
    const author = await apiUser('autorcopia');
    const reader = await apiUser('lectorcopia');
    const id = unique();
    const name = `Mole de olla ${id}`;
    const storeName = `Tianguis ${id}`;
    const storeUid = await apiCreateStore(author, storeName);
    const original = await apiCreateRecipe(author, {
      name,
      visibility: 'public',
      ingredients: [
        {
          ingredientUid: ingredientUid('Jitomate'),
          quantity: { num: 3, den: 1, text: '3' },
          unitUid: unitUid('Pieza'),
          storeUid,
        },
      ],
    });

    await signIn(page, reader);
    await expectInApp(page);
    await page.goto(`/recetas/ver/?id=${original.uid}&from=buscar`);
    await expect(h1(page, name)).toBeVisible({ timeout: 20_000 });
    // The public detail never shows the author's stores.
    await expect(page.getByText(storeName)).toHaveCount(0);
    await page.getByRole('button', { name: 'Guardar receta' }).click();
    await page.getByRole('link', { name: 'Ver mi copia' }).click();
    await expect(h1(page, name)).toBeVisible();
    await expect(page.getByText(`Receta de @${author.username}`)).toBeVisible();
    await expect(page.getByText(storeName)).toHaveCount(0);
    await expectSynced(page);
    const copyUid = new URL(page.url()).searchParams.get('id')!;

    // On the server: a separate recipe of the reader, no stores, credited.
    const copy = (await serverRecipes(reader)).find((recipe) => recipe.uid === copyUid)!;
    expect(copy).toBeTruthy();
    expect(copy.copiedFrom).toEqual({ recipeUid: original.uid, authorName: author.username });
    expect(copy.ingredients.every((line) => line.storeUid === null)).toBe(true);

    // The reader edits the copy: the store field starts empty, the name changes.
    await page.getByRole('link', { name: /Editar/ }).click();
    await expect(h1(page, 'Editar receta')).toBeVisible();
    await expect(row(page, 1).getByRole('combobox', { name: /Dónde comprar/ })).toHaveValue('');
    const renamed = `Mole de olla de casa ${id}`;
    await nameField(page).fill(renamed);
    await page.getByRole('button', { name: 'Guardar receta' }).click();
    await expect(h1(page, renamed)).toBeVisible();
    await expect(page.getByText(`Receta de @${author.username}`)).toBeVisible();
    await expectSynced(page);

    // The original is untouched, and the author deleting it leaves the copy.
    const stored = (await serverRecipes(author)).find((recipe) => recipe.uid === original.uid)!;
    expect(stored.name).toBe(name);
    await apiDelete(author, 'recipes', original.uid, stored.version);
    await page.goto(`/recetas/ver/?id=${copyUid}`);
    await expect(h1(page, renamed)).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText(`Receta de @${author.username}`)).toBeVisible();
  });
});
