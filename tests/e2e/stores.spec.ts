import { unique } from '../support/ids';
import { apiUser, expect, expectInApp, signIn, signedIn, test } from './support/app';
import {
  apiCreateRecipe,
  apiPut,
  expectSynced,
  ingredientUid,
  serverChanges,
  unitUid,
} from './support/recipes';

test.describe('Cuenta: Mis tiendas, against the real backend', () => {
  test('add, duplicate error, rename and delete', async ({ page }) => {
    const user = await signedIn(page, 'store');
    const id = unique();
    await page.goto('/cuenta/');
    await expectInApp(page, 'Cuenta');
    const section = page.getByRole('region', { name: 'Mis tiendas' });
    await expect(section.getByText('Aún no tienes tiendas.')).toBeVisible();

    // Add.
    const input = section.getByRole('textbox', { name: 'Nueva tienda' });
    await input.fill(`Súper Mercado ${id}`);
    await section.getByRole('button', { name: 'Agregar tienda' }).click();
    await expect(page.getByText(`Tienda «Súper Mercado ${id}» agregada`)).toBeVisible();
    const list = section.getByRole('list', { name: 'Tiendas' });
    await expect(list.getByRole('listitem')).toHaveText([new RegExp(`Súper Mercado ${id}`)]);
    await expect(input).toHaveValue('');

    // Duplicate: same name ignoring case, accents and spaces.
    await input.fill(`  super   MERCADO ${id} `);
    await section.getByRole('button', { name: 'Agregar tienda' }).click();
    await expect(input).toHaveAttribute('aria-invalid', 'true');
    await expect(input).toHaveAccessibleDescription(/Ya tienes una tienda con ese nombre\./);
    await expect(list.getByRole('listitem')).toHaveCount(1);

    // An empty name is refused too.
    await input.fill('   ');
    await section.getByRole('button', { name: 'Agregar tienda' }).click();
    await expect(input).toHaveAttribute('aria-invalid', 'true');
    await expect(list.getByRole('listitem')).toHaveCount(1);

    await input.fill(`Abarrotes ${id}`);
    await input.press('Enter');
    await expect(list.getByRole('listitem')).toHaveText([
      new RegExp(`Abarrotes ${id}`),
      new RegExp(`Súper Mercado ${id}`),
    ]);

    // Rename: into the other one's name is refused, a new name is saved.
    await section.getByRole('button', { name: `Cambiar el nombre de Abarrotes ${id}` }).click();
    const dialog = page.getByRole('dialog', { name: 'Cambiar nombre de la tienda' });
    const nameInput = dialog.getByRole('textbox', { name: 'Nombre' });
    await expect(nameInput).toHaveValue(`Abarrotes ${id}`);
    await nameInput.fill(`SUPER mercado ${id}`);
    await dialog.getByRole('button', { name: 'Guardar nombre' }).click();
    await expect(nameInput).toHaveAccessibleDescription(/Ya tienes una tienda con ese nombre\./);
    await nameInput.fill(`Tiendita ${id}`);
    await dialog.getByRole('button', { name: 'Guardar nombre' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByText('Tienda actualizada')).toBeVisible();
    await expect(list.getByRole('listitem')).toHaveText([
      new RegExp(`Súper Mercado ${id}`),
      new RegExp(`Tiendita ${id}`),
    ]);

    // Delete.
    await section.getByRole('button', { name: `Eliminar Súper Mercado ${id}` }).click();
    const confirm = page.getByRole('alertdialog', {
      name: `¿Eliminar la tienda «Súper Mercado ${id}»?`,
    });
    await expect(confirm).toContainText('Ninguna receta la usa.');
    await confirm.getByRole('button', { name: 'Eliminar tienda' }).click();
    await expect(page.getByText('Tienda eliminada')).toBeVisible();
    await expect(list.getByRole('listitem')).toHaveText([new RegExp(`Tiendita ${id}`)]);

    // The server ends up with exactly that. The store that was added and
    // deleted before the next sync may never have been sent at all.
    await expectSynced(page);
    await expect
      .poll(
        async () =>
          (await serverChanges(user))
            .filter((change) => change.entity === 'store' && change.record !== null)
            .map((change) => change.record?.name),
        { timeout: 20_000 },
      )
      .toEqual([`Tiendita ${id}`]);

    // And a reload reads the same from the device.
    await page.reload();
    await expectInApp(page, 'Cuenta');
    await expect(list.getByRole('listitem')).toHaveText([new RegExp(`Tiendita ${id}`)]);
  });

  test('deleting a store used by a recipe says so and leaves the recipe without it', async ({
    page,
  }) => {
    const user = await apiUser('storeuse');
    const id = unique();
    const store = await apiPut<{ uid: string }>(user, 'stores', { name: `La Central ${id}` });
    const recipe = await apiCreateRecipe(user, {
      name: `Con tienda ${id}`,
      ingredients: [
        {
          ingredientUid: ingredientUid('Cebolla'),
          unitUid: unitUid('Pieza'),
          quantity: { num: 1, den: 1, text: '1' },
          storeUid: store.uid,
        },
      ],
    });
    await signIn(page, user);
    await expectInApp(page);

    await page.goto(`/recetas/ver/?id=${recipe.uid}`);
    await expect(page.getByRole('region', { name: 'Ingredientes' })).toContainText(
      `La Central ${id}`,
    );

    await page.goto('/cuenta/');
    await expectInApp(page, 'Cuenta');
    await page.getByRole('button', { name: `Eliminar La Central ${id}` }).click();
    const confirm = page.getByRole('alertdialog');
    await expect(confirm).toContainText('1 receta la usa.');
    await confirm.getByRole('button', { name: 'Eliminar tienda' }).click();
    await expect(page.getByText('Tienda eliminada')).toBeVisible();
    await expectSynced(page);

    await page.goto(`/recetas/ver/?id=${recipe.uid}`);
    await expect(page.getByRole('region', { name: 'Ingredientes' })).toContainText('Cebolla');
    await expect(page.getByRole('region', { name: 'Ingredientes' })).not.toContainText(
      `La Central ${id}`,
    );
    // The edit form does not offer it again and the recipe still saves.
    await page.getByRole('link', { name: 'Editar' }).click();
    await expect(
      page
        .getByRole('group', { name: 'Ingrediente 1', exact: true })
        .getByRole('combobox', { name: /Dónde comprar/ }),
    ).toHaveValue('');
    await page.getByRole('button', { name: 'Guardar receta' }).click();
    await expect(page).toHaveURL(/\/recetas\/ver\//);
    await expectSynced(page);
    await expect(page.getByText('No pudimos enviar esta receta')).toHaveCount(0);
  });
});
