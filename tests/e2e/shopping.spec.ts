/**
 * Phase 5 main flows against the real backend (TASKS 5.8): the list is
 * generated with the plan, totals are summed across units and grouped by
 * store, marks work with and without connection, the PDF downloads, and
 * deleting the plan takes the list with it.
 * Functional: runs on the desktop project only.
 */
import { unique } from '../support/ids';
import { apiUser, expect, expectInApp, test } from './support/app';
import { expectSynced, serverChanges } from './support/recipes';
import {
  acceptPlanAndOpenShopping,
  product,
  progress,
  seedShoppingRecipes,
  toggle,
  serverItems,
} from './support/shopping';

test.describe('shopping list against the real backend', () => {
  test('totals by store, origin, marks online and offline, and the same list on the server', async ({
    page,
    context,
  }) => {
    const user = await apiUser('compras');
    const id = unique();
    const seed = await seedShoppingRecipes(user, id);
    await acceptPlanAndOpenShopping(page, user, `Compras ${id}`);

    // 1 taza + 500 ml of milk at the same store is one product of 740 ml.
    const store = page.getByRole('region', { name: seed.store });
    const unassigned = page.getByRole('region', { name: 'Sin asignar' });
    await expect(store.getByRole('checkbox')).toHaveCount(1);
    await expect(store.getByRole('checkbox', { name: '740 ml de leche' })).toBeVisible();
    await expect(unassigned.getByRole('checkbox')).toHaveCount(2);
    await expect(unassigned.getByRole('checkbox', { name: '500 g de pollo' })).toBeVisible();
    await expect(unassigned.getByRole('checkbox', { name: '2 piezas de jitomate' })).toBeVisible();
    await expect(progress(page)).toHaveText('0 de 3 comprados');

    // Where the milk comes from: both recipes, each with its own amount.
    await page.getByRole('button', { name: 'Ver origen de 740 ml de leche' }).click();
    const origin = page.getByRole('list', { name: 'Origen de 740 ml de leche' });
    await expect(origin.getByRole('link', { name: seed.breakfast })).toBeVisible();
    await expect(origin.getByRole('link', { name: seed.lunch })).toBeVisible();
    await expect(origin.getByText(/1 taza/)).toBeVisible();
    await expect(origin.getByText(/500 ml/)).toBeVisible();

    await expectSynced(page);
    expect((await serverItems(user)).map((item) => item.ingredientName).sort()).toEqual([
      'Jitomate',
      'Leche',
      'Pollo',
    ]);

    await toggle(page, '740 ml de leche', true);
    await expect(progress(page)).toHaveText('1 de 3 comprados');
    await expectSynced(page);
    const milk = (await serverItems(user)).find((item) => item.ingredientName === 'Leche');
    expect(milk).toMatchObject({
      checked: true,
      quantity: { num: 740, den: 1 },
      unitName: 'ml',
    });
    expect(milk?.sources).toHaveLength(2);

    // Without connection the mark stays on the device and is sent later.
    await context.setOffline(true);
    await toggle(page, '500 g de pollo', true);
    await toggle(page, '740 ml de leche', false);
    await expect(progress(page)).toHaveText('1 de 3 comprados');
    await page.reload();
    await expect(product(page, '500 g de pollo')).toBeChecked();
    await expect(product(page, '740 ml de leche')).not.toBeChecked();
    await context.setOffline(false);
    await expectSynced(page);
    const marks = Object.fromEntries(
      (await serverItems(user)).map((item) => [item.ingredientName, item.checked]),
    );
    expect(marks).toEqual({ Leche: false, Pollo: true, Jitomate: false });
  });

  test('the PDF downloads with the name of the plan', async ({ page }) => {
    const user = await apiUser('pdf');
    const id = unique();
    await seedShoppingRecipes(user, id);
    await acceptPlanAndOpenShopping(page, user, 'Súper del sábado');

    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Descargar PDF' }).click(),
    ]);
    expect(download.suggestedFilename()).toBe('lista-de-compras-super-del-sabado.pdf');
    const stream = await download.createReadStream();
    const chunks: Buffer[] = [];
    for await (const chunk of stream) chunks.push(chunk as Buffer);
    const file = Buffer.concat(chunks);
    expect(file.subarray(0, 5).toString()).toBe('%PDF-');
    expect(file.length).toBeGreaterThan(1000);
  });

  test('deleting the plan deletes its list on the server too', async ({ page }) => {
    const user = await apiUser('borralista');
    const id = unique();
    await seedShoppingRecipes(user, id);
    const name = `Plan a borrar ${id}`;
    await acceptPlanAndOpenShopping(page, user, name);
    await expectSynced(page);
    expect(await serverItems(user)).toHaveLength(3);

    await page.goto('/despensa/');
    await expectInApp(page, 'Despensa');
    await page.getByRole('button', { name: `Eliminar plan «${name}»` }).click();
    const confirm = page.getByRole('alertdialog', { name: `¿Eliminar el plan «${name}»?` });
    await expect(confirm.getByText('También se eliminará su lista de compras.')).toBeVisible();
    await confirm.getByRole('button', { name: 'Eliminar plan' }).click();
    await expect(page.getByText('Plan eliminado')).toBeVisible();
    await expectSynced(page);

    const changes = await serverChanges(user);
    const lists = changes.filter((change) => change.entity === 'shopping-list');
    const items = changes.filter((change) => change.entity === 'shopping-list-item');
    expect(lists).toHaveLength(1);
    expect(items).toHaveLength(3);
    expect([...lists, ...items].every((change) => change.deletedAt !== null)).toBe(true);
  });
});
