/**
 * Improvements of 13 Dec 2026 against the real backend (TASKS M.1-M.4): a meal
 * added to one day and one removed from another while reviewing a plan, and
 * the pantry review after accepting it (an item already at home, an extra
 * one added by hand), down to the shopping list and the server.
 * Also several complementos on one day (TASKS O.3, 15 Dec 2026).
 * Functional: runs on the desktop project only.
 */
import { addDays, type PlanDate } from '@despensa/shared';
import type { Plan, ShoppingListItem } from '@despensa/types';
import { unique } from '../support/ids';
import { apiUser, expect, h1, test } from './support/app';
import { expectSynced, pickOption, serverChanges } from './support/recipes';
import {
  acceptPlan,
  configurePlan,
  openNewPlan,
  reviewHeading,
  seedRecipes,
  serverPlans,
} from './support/plans';
import { product, progress, seedShoppingRecipes, serverItems } from './support/shopping';

test.describe('meals per day and pantry review', () => {
  test('a dessert on one day only, and one lunch removed', async ({ page }) => {
    const user = await apiUser('pordia');
    const id = unique();
    await seedRecipes(user, id, { comida: 7, postre: 1 });
    const name = `Semana a mi gusto ${id}`;

    await openNewPlan(page, user);
    await configurePlan(page, { type: 'Una semana', mealTypes: ['Comida'], name });
    await expect(reviewHeading(page)).toBeVisible();

    // A dessert on the second day of the plan.
    const addButtons = page.getByRole('button', { name: /^Agregar comida al / });
    await expect(addButtons).toHaveCount(7);
    await addButtons.nth(1).click();
    const choose = page.getByRole('dialog', { name: /^Agregar comida al / });
    await choose
      .getByRole('list', { name: 'Tipos de comida' })
      .getByRole('button', { name: 'Postre' })
      .click();
    await expect(choose).toBeHidden();
    await expect(page.getByRole('button', { name: /^Quitar postre del / })).toHaveCount(1);
    await expect(page.getByRole('table').getByText(`postre 1 ${id}`)).toBeVisible();

    // The lunch of the last day goes away; undo brings it back, and it goes again.
    const lunches = page.getByRole('button', { name: /^Quitar comida del / });
    await expect(lunches).toHaveCount(7);
    await lunches.last().click();
    await expect(lunches).toHaveCount(6);
    await page.getByRole('button', { name: 'Deshacer' }).click();
    await expect(lunches).toHaveCount(7);
    await lunches.last().click();
    await expect(lunches).toHaveCount(6);

    await acceptPlan(page, name);
    await expectSynced(page);
    const [plan] = await serverPlans(user);
    expect(plan?.mealTypes).toEqual(['comida', 'postre']);
    const meals = (plan as Plan).meals;
    expect(meals.filter((meal) => meal.mealType === 'comida')).toHaveLength(6);
    const desserts = meals.filter((meal) => meal.mealType === 'postre');
    expect(desserts).toHaveLength(1);
    // The second day got the dessert; the last day kept no meal at all.
    expect(desserts[0]?.date).toBe(addDays(plan!.startDate as PlanDate, 1));
    expect(meals.some((meal) => meal.date === plan?.endDate)).toBe(false);
  });

  test('several complementos on one day, in the review and in the accepted plan', async ({
    page,
  }) => {
    const user = await apiUser('complemento');
    const id = unique();
    await seedRecipes(user, id, { comida: 1, complemento: 4 });
    const name = `Con complementos ${id}`;

    await openNewPlan(page, user);
    await configurePlan(page, { type: 'Un día', mealTypes: ['Comida', 'Complemento'], name });
    await expect(reviewHeading(page)).toBeVisible();

    // One complemento per day from the generator, named without a number.
    const removeButtons = page.getByRole('button', { name: /^Quitar complemento( \d)? del / });
    await expect(removeButtons).toHaveCount(1);
    await expect(page.getByRole('button', { name: /^Quitar complemento del / })).toHaveCount(1);

    // "Agregar comida" still offers Complemento: two more, numbered 1..3.
    const addComplemento = async () => {
      await page.getByRole('button', { name: /^Agregar comida al / }).click();
      const dialog = page.getByRole('dialog', { name: /^Agregar comida al / });
      await dialog
        .getByRole('list', { name: 'Tipos de comida' })
        .getByRole('button', { name: 'Complemento' })
        .click();
      await expect(dialog).toBeHidden();
    };
    await addComplemento();
    await expect(removeButtons).toHaveCount(2);
    await expect(page.getByRole('button', { name: /^Quitar complemento 1 del / })).toBeVisible();
    await expect(page.getByRole('button', { name: /^Quitar complemento 2 del / })).toBeVisible();
    // Focus goes to the new slot.
    await expect(
      page.getByRole('button', { name: /^Buscar receta para Complemento 2 del / }),
    ).toBeFocused();
    await addComplemento();
    await expect(removeButtons).toHaveCount(3);

    // Removing the second one and undoing brings it back.
    await page.getByRole('button', { name: /^Quitar complemento 2 del / }).click();
    await expect(removeButtons).toHaveCount(2);
    await page.getByRole('button', { name: 'Deshacer' }).click();
    await expect(removeButtons).toHaveCount(3);

    // Different recipes while there are enough of them.
    await acceptPlan(page, name, true);
    await expectSynced(page);
    let [plan] = await serverPlans(user);
    let sides = (plan as Plan).meals.filter((meal) => meal.mealType === 'complemento');
    expect(sides).toHaveLength(3);
    expect(new Set(sides.map((meal) => meal.seq)).size).toBe(3);
    expect(new Set(sides.map((meal) => meal.recipeUid)).size).toBe(3);
    expect(plan?.mealTypes).toEqual(['comida', 'complemento']);

    // The accepted plan takes a fourth one from its Plan tab.
    await page.getByRole('tab', { name: 'Plan' }).click();
    await addComplemento();
    await expect(removeButtons).toHaveCount(4);
    await expectSynced(page);
    await expect
      .poll(async () => {
        [plan] = await serverPlans(user);
        return (plan as Plan).meals.filter((meal) => meal.mealType === 'complemento').length;
      })
      .toBe(4);
    sides = (plan as Plan).meals.filter((meal) => meal.mealType === 'complemento');
    expect(new Set(sides.map((meal) => meal.seq)).size).toBe(4);
  });

  test('pantry review: what is at home is not bought, an extra is', async ({ page }) => {
    const user = await apiUser('revisar');
    const id = unique();
    await seedShoppingRecipes(user, id);
    const name = `Revisión ${id}`;
    await openNewPlan(page, user);
    await configurePlan(page, { type: 'Un día', mealTypes: ['Desayuno', 'Comida'], name });
    await expect(reviewHeading(page)).toBeVisible();
    await acceptPlan(page, name);

    // Already at home: it moves to "Ya lo tengo" and can come back.
    await page.getByRole('button', { name: 'No lo necesito: 2 piezas de jitomate' }).click();
    const atHome = page.getByRole('region', { name: 'Ya lo tengo' });
    await expect(
      atHome.getByRole('button', { name: 'Volver a agregar: 2 piezas de jitomate' }),
    ).toBeVisible();

    // An extra the recipes do not ask for.
    await pickOption(page.getByRole('combobox', { name: 'Ingrediente' }), 'Pimienta negra');
    await page.getByRole('textbox', { name: 'Cantidad' }).fill('50');
    await pickOption(page.getByRole('combobox', { name: 'Unidad' }), 'Gramo');
    await page.getByRole('button', { name: 'Agregar a la lista' }).click();
    await expect(
      page.getByRole('button', { name: 'Eliminar: 50 g de pimienta negra' }),
    ).toBeVisible();

    await page.getByRole('link', { name: 'Continuar a la lista de compras' }).click();
    await expect(h1(page, name)).toBeVisible();
    await expect(product(page, '50 g de pimienta negra')).toBeVisible();
    await expect(product(page, '2 piezas de jitomate')).toHaveCount(0);
    await expect(progress(page)).toHaveText('0 de 3 comprados');
    await expect(page.getByText(/1 producto que ya tienes no aparece en la lista/)).toBeVisible();
    await expect(page.getByText('Agregado por ti')).toBeVisible();

    await expectSynced(page);
    const items = Object.fromEntries(
      (await serverItems(user)).map((item: ShoppingListItem) => [item.ingredientName, item]),
    );
    expect(items['Jitomate']).toMatchObject({ excluded: true, origin: 'recipes' });
    expect(items['Pimienta negra']).toMatchObject({
      excluded: false,
      origin: 'manual',
      sources: [],
      quantity: { num: 50, den: 1 },
    });
    expect(items['Leche']).toMatchObject({ excluded: false, origin: 'recipes' });

    // The list on the server has one header for the plan, untouched by the review.
    expect((await serverChanges(user)).filter((c) => c.entity === 'shopping-list')).toHaveLength(1);
  });
});
