import type { Page } from '@playwright/test';
import type { Plan } from '@despensa/types';
import { expect, expectInApp, h1, signIn, type ApiUser } from './app';
import { apiCreateRecipe, choose, serverChanges } from './recipes';

/** Publishes nothing: private recipes of the user, `count` per meal type. */
export async function seedRecipes(
  user: ApiUser,
  id: string,
  counts: Record<string, number>,
): Promise<string[]> {
  const names: string[] = [];
  for (const [mealType, count] of Object.entries(counts)) {
    for (let index = 1; index <= count; index += 1) {
      const name = `${mealType} ${index} ${id}`;
      await apiCreateRecipe(user, { name, mealTypes: [mealType] });
      names.push(name);
    }
  }
  return names;
}

/** Signs in and opens the wizard on its first step. */
export async function openNewPlan(page: Page, user: ApiUser): Promise<void> {
  await signIn(page, user);
  await expectInApp(page);
  await page.goto('/despensa/nuevo/');
  await expect(h1(page, 'Nuevo plan')).toBeVisible();
  await expect(page.getByRole('heading', { level: 2, name: 'Configura tu plan' })).toBeVisible();
}

export interface PlanSetup {
  type: 'Un día' | 'Una semana' | 'Rango personalizado';
  mealTypes: string[];
  name?: string;
}

/** Fills step 1 and presses "Generar plan". */
export async function configurePlan(page: Page, setup: PlanSetup): Promise<void> {
  await choose(page, 'Tipo de plan', setup.type);
  for (const mealType of setup.mealTypes) await choose(page, 'Tipos de comida', mealType);
  if (setup.name) await page.getByRole('textbox', { name: 'Nombre del plan' }).fill(setup.name);
  await page.getByRole('button', { name: 'Generar plan' }).click();
}

export const reviewHeading = (page: Page) =>
  page.getByRole('heading', { level: 2, name: 'Revisa tu plan' });

export const searchSlotButtons = (page: Page, mealType: string) =>
  page.getByRole('button', { name: new RegExp(`^Buscar receta para ${mealType} del `) });

export const shuffleSlotButtons = (page: Page, mealType: string) =>
  page.getByRole('button', { name: new RegExp(`^Generar otra receta para ${mealType} del `) });

/** Live plans the server holds for the user. */
export async function serverPlans(user: ApiUser): Promise<Plan[]> {
  return (await serverChanges(user))
    .filter((change) => change.entity === 'pantry-plan' && change.record)
    .map((change) => change.record as unknown as Plan);
}

/**
 * Presses "Aceptar plan": the plan is saved and the pantry review opens.
 * With `openPlan`, follows its back link to the plan detail.
 */
export async function acceptPlan(page: Page, name: string, openPlan = false): Promise<void> {
  await page.getByRole('button', { name: 'Aceptar plan' }).click();
  await expect(h1(page, 'Revisa tu despensa')).toBeVisible();
  await expect(page).toHaveURL(/\/despensa\/revisar\/\?id=[0-9a-f-]{36}&nuevo=1$/);
  if (openPlan) {
    await page.getByRole('link', { name, exact: true }).click();
    await expect(h1(page, name)).toBeVisible();
  }
}
