import type { Page } from '@playwright/test';
import type { ShoppingListItem } from '@despensa/types';
import { apiCreateStore, expect, h1, type ApiUser } from './app';
import { apiCreateRecipe, ingredientUid, serverChanges, unitUid } from './recipes';
import { acceptPlan, configurePlan, openNewPlan, reviewHeading } from './plans';

const line = (ingredient: string, text: string, unit: string, storeUid?: string) => ({
  ingredientUid: ingredientUid(ingredient),
  quantity: { num: Number(text), den: 1, text },
  unitUid: unitUid(unit),
  storeUid: storeUid ?? null,
});

export interface ShoppingSeed {
  store: string;
  breakfast: string;
  lunch: string;
}

/**
 * One breakfast and one lunch, so a one-day plan has no random choice:
 * milk in two volume units at the same store (1 taza + 500 ml = 740 ml),
 * chicken and tomato without store.
 */
export async function seedShoppingRecipes(user: ApiUser, id: string): Promise<ShoppingSeed> {
  const store = `Mercado ${id}`;
  const storeUid = await apiCreateStore(user, store);
  const breakfast = `Licuado ${id}`;
  const lunch = `Pollo en leche ${id}`;
  await apiCreateRecipe(user, {
    name: breakfast,
    mealTypes: ['desayuno'],
    ingredients: [line('Leche', '1', 'Taza', storeUid)],
  });
  await apiCreateRecipe(user, {
    name: lunch,
    mealTypes: ['comida'],
    ingredients: [
      line('Leche', '500', 'Mililitro', storeUid),
      line('Pollo', '500', 'Gramo'),
      line('Jitomate', '2', 'Pieza'),
    ],
  });
  return { store, breakfast, lunch };
}

/** Creates the one-day plan through the wizard and opens its shopping tab. */
export async function acceptPlanAndOpenShopping(
  page: Page,
  user: ApiUser,
  name: string,
): Promise<void> {
  await openNewPlan(page, user);
  await configurePlan(page, { type: 'Un día', mealTypes: ['Desayuno', 'Comida'], name });
  await expect(reviewHeading(page)).toBeVisible();
  await acceptPlan(page, name);
  // On phones the "Plan creado" toast sits over the bottom of the screen, and
  // the pointer left on it after "Aceptar plan" keeps it open: close it.
  const toast = page.getByRole('region', { name: 'Avisos' });
  if (await toast.getByRole('button', { name: 'Cerrar aviso' }).count()) {
    await toast.getByRole('button', { name: 'Cerrar aviso' }).first().click();
  }
  await page.getByRole('link', { name: 'Continuar a la lista de compras' }).click();
  await expect(h1(page, name)).toBeVisible();
  await expect(page).toHaveURL(/tab=compras/);
  await expect(page.getByRole('heading', { level: 2, name: 'Lista de compras' })).toBeVisible();
}

export const progress = (page: Page) => page.locator('[data-shopping-progress]');

export const product = (page: Page, name: string) =>
  page.getByRole('checkbox', { name, exact: true });

/** Products the server holds for the user, deleted ones included when asked. */
export async function serverItems(user: ApiUser): Promise<ShoppingListItem[]> {
  return (await serverChanges(user))
    .filter((change) => change.entity === 'shopping-list-item' && change.record)
    .map((change) => change.record as unknown as ShoppingListItem);
}

/**
 * Clicks a checkbox the way a person does, on its label: the input itself is
 * visually hidden under the drawn box (React Aria), so it cannot be clicked.
 */
export async function toggle(page: Page, name: string, checked: boolean): Promise<void> {
  const box = product(page, name);
  if ((await box.isChecked()) !== checked) {
    await box.locator('xpath=ancestor::label[1]').click();
  }
  await expect(box).toBeChecked({ checked });
}
