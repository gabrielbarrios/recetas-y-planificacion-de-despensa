import type { Page } from '@playwright/test';
import { expect, expectInApp, h1, syncIndicator } from './app';

/** Waits until the indicator reports that many conflicts. */
export async function expectConflicts(page: Page, count: number): Promise<void> {
  await expect(syncIndicator(page)).toHaveAccessibleName(
    new RegExp(`^Sincronización: ${count} conflictos?$`),
    { timeout: 20_000 },
  );
}

export async function openConflicts(page: Page): Promise<void> {
  await page.goto('/cuenta/conflictos/');
  await expect(h1(page, 'Conflictos de sincronización')).toBeVisible();
}

export const conflict = (page: Page, name: string) =>
  page.getByRole('region', { name, exact: true });

/** Renames a store from Cuenta; works offline. */
export async function renameStore(page: Page, from: string, to: string): Promise<void> {
  await page.goto('/cuenta/');
  await expectInApp(page, 'Cuenta');
  const section = page.getByRole('region', { name: 'Mis tiendas' });
  await section.getByRole('button', { name: `Cambiar el nombre de ${from}` }).click();
  const dialog = page.getByRole('dialog', { name: 'Cambiar nombre de la tienda' });
  await dialog.getByRole('textbox', { name: 'Nombre' }).fill(to);
  await dialog.getByRole('button', { name: 'Guardar nombre' }).click();
  await expect(dialog).toBeHidden();
}
