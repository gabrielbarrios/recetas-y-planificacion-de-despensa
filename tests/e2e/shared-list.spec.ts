/**
 * Shared shopping list (TASKS N.6): the owner shares the list by link, a
 * second account opens it (sign-in first), both check products and each mark
 * shows who made it, and "Dejar de compartir" takes the access back.
 * Functional: runs on the desktop project only.
 */
import type { Page } from '@playwright/test';
import { API_URL } from '../support/env';
import { unique } from '../support/ids';
import { apiUser, expect, fillLogin, h1, test, type ApiUser } from './support/app';
import {
  acceptPlanAndOpenShopping,
  product,
  seedShoppingRecipes,
  toggle,
} from './support/shopping';
import { expectSynced } from './support/recipes';

const shareDialog = (page: Page) =>
  page.getByRole('dialog', { name: 'Compartir lista de compras' });

async function sharedWithMe(user: ApiUser): Promise<{ token: string; planName: string }[]> {
  const response = await fetch(`${API_URL}/shared-lists`, {
    headers: { authorization: `Bearer ${user.jwt}` },
  });
  expect(response.status).toBe(200);
  return ((await response.json()) as { data: { token: string; planName: string }[] }).data;
}

test.describe('shared shopping list', () => {
  test('a second account opens the link, checks products, and loses access when sharing stops', async ({
    page,
    context,
  }) => {
    const owner = await apiUser('dueno');
    const member = await apiUser('miembro');
    const id = unique();
    const planName = `Semana compartida ${id}`;
    await seedShoppingRecipes(owner, id);

    // The owner creates the plan (the helper signs in) and checks the milk.
    await acceptPlanAndOpenShopping(page, owner, planName);
    await toggle(page, '740 ml de leche', true);
    // Sharing needs the list on the server.
    await expectSynced(page);
    await expect(page.getByText(`marcado por ${owner.username}`)).toBeVisible();

    // Share: link, WhatsApp, nobody has opened it yet.
    await page.getByRole('button', { name: 'Compartir lista' }).click();
    const dialog = shareDialog(page);
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText('cuenta de Despensa');
    await dialog.getByRole('button', { name: 'Crear enlace' }).click();
    const linkField = dialog.getByRole('textbox', { name: 'Enlace de la lista' });
    await expect(linkField).toHaveValue(/\/compartida\/\?t=[A-Za-z0-9_-]{43}$/);
    const link = await linkField.inputValue();
    const token = new URL(link).searchParams.get('t')!;
    const whatsapp = dialog.getByRole('link', { name: /Compartir por WhatsApp/ });
    await expect(whatsapp).toHaveAttribute('href', /^https:\/\/wa\.me\/\?text=/);
    expect(decodeURIComponent((await whatsapp.getAttribute('href'))!)).toContain(link);
    await expect(dialog).toContainText('Todavía nadie ha abierto el enlace.');
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();

    // The second person, in a clean profile: sign-in first, then the list.
    const memberContext = await context.browser()!.newContext();
    const second = await memberContext.newPage();
    try {
      await second.goto(new URL(link).pathname + new URL(link).search);
      await expect(h1(second, 'Inicia sesión')).toBeVisible({ timeout: 20_000 });
      await expect(second).toHaveURL(/next=%2Fcompartida%2F/);
      await expect(second.getByText(/necesitas una cuenta de Despensa/)).toBeVisible();
      await fillLogin(second, member.username, member.password);
      await second.getByRole('button', { name: 'Iniciar sesión' }).click();

      // Only the list: name, dates, owner; no PDF, print, review or plan tab.
      await expect(h1(second, planName)).toBeVisible({ timeout: 20_000 });
      await expect(second).toHaveURL(new RegExp(`/compartida/\\?t=${token}`));
      await expect(second.getByText(`Lista de ${owner.username}`)).toBeVisible();
      await expect(second.getByRole('button', { name: /Descargar PDF|Imprimir/ })).toHaveCount(0);
      await expect(second.getByRole('link', { name: /Revisar despensa/ })).toHaveCount(0);
      await expect(second.getByRole('tab')).toHaveCount(0);
      await expect(second.getByRole('navigation', { name: 'Principal' })).toHaveCount(0);

      // The owner's mark shows who made it; the member adds one.
      await expect(product(second, '740 ml de leche')).toBeChecked();
      await expect(second.getByText(`marcado por ${owner.username}`)).toBeVisible();
      await toggle(second, '500 g de pollo', true);
      await expect(second.getByText(`marcado por ${member.username}`)).toBeVisible();
      await expect(second.getByText('2 de 3 comprados').first()).toBeVisible();

      // "Ocultar comprados" leaves only what is still to buy.
      await second
        .getByRole('checkbox', { name: 'Ocultar comprados' })
        .locator('xpath=ancestor::label[1]')
        .click();
      await expect(product(second, '740 ml de leche')).toHaveCount(0);
      await expect(product(second, '500 g de pollo')).toHaveCount(0);
      await expect(product(second, '2 piezas de jitomate')).toBeVisible();
      await second
        .getByRole('checkbox', { name: 'Ocultar comprados' })
        .locator('xpath=ancestor::label[1]')
        .click();
      await expect(product(second, '740 ml de leche')).toBeVisible();

      // The server lists it as shared with the member.
      expect((await sharedWithMe(member)).map((list) => list.token)).toEqual([token]);
      expect(await sharedWithMe(owner)).toEqual([]);

      // The member's Despensa offers it under "Compartidas contigo".
      await second.goto('/despensa/');
      await expect(
        second.getByRole('heading', { level: 2, name: 'Compartidas contigo' }),
      ).toBeVisible({ timeout: 20_000 });
      // The member has no plans of their own: the only link with this name is the shared one.
      await expect(second.getByRole('link', { name: planName })).toBeVisible();
      await expect(second.getByText(`Lista de ${owner.username}`)).toBeVisible();

      // The owner sees the member's mark and who they shared with.
      await page.reload();
      await expect(h1(page, planName)).toBeVisible({ timeout: 20_000 });
      await expect(product(page, '500 g de pollo')).toBeChecked({ timeout: 20_000 });
      await expect(page.getByText(`marcado por ${member.username}`)).toBeVisible();
      await page.getByRole('button', { name: 'Compartir lista' }).click();
      await expect(dialog).toContainText(`@${member.username}`);

      // Stop sharing: confirm, and the member loses the list.
      await dialog.getByRole('button', { name: 'Dejar de compartir' }).click();
      const confirm = page.getByRole('alertdialog', {
        name: new RegExp(`¿Dejar de compartir «${planName}»`),
      });
      await expect(confirm).toBeVisible();
      await confirm.getByRole('button', { name: 'Dejar de compartir' }).click();
      await expect(page.getByText('Dejaste de compartir la lista').first()).toBeVisible();

      await second.goto(new URL(link).pathname + new URL(link).search);
      await expect(h1(second, 'Este enlace ya no está disponible')).toBeVisible({
        timeout: 20_000,
      });
      await expect(second.getByRole('checkbox')).toHaveCount(0);
      expect(await sharedWithMe(member)).toEqual([]);
    } finally {
      await memberContext.close();
    }
  });

  test('the shared endpoints need a session and a valid link', async () => {
    const owner = await apiUser('privdueno');
    const stranger = await apiUser('extrano');
    const fake = 'A'.repeat(43);

    const anonymous = await fetch(`${API_URL}/shared-lists/${fake}`);
    expect(anonymous.status).toBe(401);
    const anonymousIndex = await fetch(`${API_URL}/shared-lists`);
    expect(anonymousIndex.status).toBe(401);

    const unknown = await fetch(`${API_URL}/shared-lists/${fake}`, {
      headers: { authorization: `Bearer ${stranger.jwt}` },
    });
    expect(unknown.status).toBe(404);
    expect(await sharedWithMe(stranger)).toEqual([]);
    expect(await sharedWithMe(owner)).toEqual([]);
  });
});
