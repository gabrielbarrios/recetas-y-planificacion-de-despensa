import { describe, expect, it } from 'vitest';
import { UNIT_SEED } from '../catalog/seed';
import { parseQuantity } from './quantity';
import { SHOPPING_LIST_LIMITS } from './shopping-list';
import {
  buildShoppingList,
  combineShoppingChoices,
  describeShoppingItem,
  formatShoppingQuantity,
  groupShoppingItemsByStore,
  mergeShoppingMarks,
  orderShoppingItems,
  reconcileShoppingList,
  sameShoppingAmount,
  shoppingItemsToBuy,
  shoppingListIsCurrent,
  shoppingProductKey,
  shoppingUnitLabel,
  type ShoppingIngredientLine,
  type ShoppingListItemState,
  type ShoppingListLine,
  type ShoppingMeal,
  type ShoppingRecipe,
  type ShoppingStore,
  type ShoppingUnit,
} from './shopping-list-builder';

const TARRO: ShoppingUnit = { uid: 'unit-tarro', name: 'Tarro', namePlural: 'Tarros' };
const UNITS: ShoppingUnit[] = [...UNIT_SEED, { ...TARRO, dimension: 'other', baseFactor: null }];

const unit = (name: string): ShoppingUnit => {
  const found = UNITS.find((item) => item.name === name);
  if (!found) throw new Error(`Unknown unit in a test: ${name}`);
  return found;
};

const SUPER: ShoppingStore = { uid: 'store-super', name: 'Súper' };
const MERCADO: ShoppingStore = { uid: 'store-mercado', name: 'Mercado' };
const ABARROTES: ShoppingStore = { uid: 'store-abarrotes', name: 'abarrotes Lupita' };
const STORES = [SUPER, MERCADO, ABARROTES];

function line(
  ingredient: string,
  amount: string,
  unitName: string,
  storeUid: string | null = null,
): ShoppingIngredientLine {
  const parsed = parseQuantity(amount);
  if (!parsed.ok) throw new Error(`Bad quantity in a test: ${amount}`);
  const found = unit(unitName);
  return {
    ingredientUid: `ing-${ingredient.toLowerCase()}`,
    ingredientName: ingredient,
    quantity: parsed.value,
    unitUid: found.uid,
    unitName: found.name,
    unitNamePlural: found.namePlural ?? null,
    storeUid,
  };
}

function recipe(name: string, ...ingredients: ShoppingIngredientLine[]): ShoppingRecipe {
  return { uid: `recipe-${name.toLowerCase().replace(/\s+/g, '-')}`, name, ingredients };
}

function meal(recipeUid: string | null, date = '2026-12-07', mealType = 'comida'): ShoppingMeal {
  return { date, mealType, recipeUid };
}

function build(
  recipes: ShoppingRecipe[],
  meals: ShoppingMeal[] = recipes.map((item) => meal(item.uid)),
  stores: ShoppingStore[] = STORES,
): ShoppingListLine[] {
  return buildShoppingList({ meals, recipes, units: UNITS, stores });
}

/** "740 ml de leche" for every line, in list order. */
const read = (lines: readonly ShoppingListLine[]): string[] =>
  lines.map((item) => describeShoppingItem(item).full);

describe('buildShoppingList: sums', () => {
  it('the example of the requirement: 1 taza de leche + 500 ml de leche = 740 ml (Q-04)', () => {
    const lines = build([
      recipe('Atole', line('Leche', '1', 'Taza')),
      recipe('Licuado', line('Leche', '500', 'Mililitro')),
    ]);

    expect(read(lines)).toEqual(['740 ml de leche']);
    expect(lines[0]).toMatchObject({
      quantity: { num: 740, den: 1 },
      unitUid: unit('Mililitro').uid,
      unitName: 'ml',
    });
  });

  it('kg and g add up and the total reads in the larger unit: 1 kg + 500 g = 1.5 kg', () => {
    const lines = build([
      recipe('Mole', line('Pollo', '1', 'Kilogramo')),
      recipe('Caldo', line('Pollo', '500', 'Gramo')),
    ]);

    expect(read(lines)).toEqual(['1.5 kg de pollo']);
    expect(lines[0]?.quantity).toEqual({ num: 3, den: 2 });
  });

  it('1500 g written in grams alone also reads 1.5 kg', () => {
    expect(read(build([recipe('Mole', line('Pollo', '1500', 'Gramo'))]))).toEqual([
      '1.5 kg de pollo',
    ]);
  });

  it('a total under one kilogram stays in grams, and under one gram goes to milligrams', () => {
    expect(
      read(
        build([
          recipe('A', line('Arroz', '250', 'Gramo'), line('Azafrán', '1/2', 'Gramo')),
          recipe('B', line('Arroz', '0.5', 'Kilogramo')),
        ]),
      ),
    ).toEqual(['750 g de arroz', '500 mg de azafrán']);
  });

  it('l and ml add up: 1 l + 750 ml = 1.75 l; 250 ml + 250 ml = 500 ml', () => {
    expect(
      read(
        build([
          recipe('A', line('Leche', '1', 'Litro'), line('Crema', '250', 'Mililitro')),
          recipe('B', line('Leche', '750', 'Mililitro'), line('Crema', '250', 'Mililitro')),
        ]),
      ),
    ).toEqual(['500 ml de crema', '1.75 l de leche']);
  });

  it('docena and pieza add up in pieces: 1 docena + 6 piezas = 18 piezas', () => {
    const lines = build([
      recipe('Flan', line('Huevo', '1', 'Docena')),
      recipe('Omelette', line('Huevo', '6', 'Pieza')),
    ]);

    expect(read(lines)).toEqual(['18 piezas de huevo']);
    expect(lines[0]?.unitUid).toBe(unit('Pieza').uid);
  });

  it('pieza and unidad are the same count; the total reads in the unit a recipe used', () => {
    expect(
      read(
        build([
          recipe('A', line('Limón', '2', 'Unidad'), line('Tortilla', '3', 'Unidad')),
          recipe('B', line('Limón', '3', 'Pieza'), line('Tortilla', '1', 'Docena')),
        ]),
      ),
    ).toEqual(['5 piezas de limón', '15 unidades de tortilla']);
  });

  it('lines written in the same kitchen unit keep it: 2 tazas + 1 taza = 3 tazas', () => {
    expect(
      read(
        build([
          recipe('A', line('Harina', '2', 'Taza'), line('Huevo', '1', 'Docena')),
          recipe('B', line('Harina', '1', 'Taza'), line('Huevo', '1', 'Docena')),
        ]),
      ),
    ).toEqual(['3 tazas de harina', '2 docenas de huevo']);
  });

  it('spoons and cups mixed are converted to metric: 1 taza + 2 cucharadas + 1 cucharadita = 275 ml', () => {
    expect(
      read(
        build([
          recipe(
            'Aderezo',
            line('Aceite', '1', 'Taza'),
            line('Aceite', '2', 'Cucharada'),
            line('Aceite', '1', 'Cucharadita'),
          ),
        ]),
      ),
    ).toEqual(['275 ml de aceite']);
  });

  it('adds fractions exactly: 1/3 + 1/3 + 1/3 taza = 1 taza; 1/2 + 1/4 = 3/4', () => {
    const lines = build([
      recipe(
        'Pan',
        line('Azúcar', '1/3', 'Taza'),
        line('Azúcar', '1/3', 'Taza'),
        line('Azúcar', '1/3', 'Taza'),
        line('Mantequilla', '1/2', 'Barra'),
        line('Mantequilla', '1/4', 'Barra'),
      ),
    ]);

    expect(read(lines)).toEqual(['1 taza de azúcar', '3/4 barras de mantequilla']);
    expect(lines[0]?.quantity).toEqual({ num: 1, den: 1 });
  });

  it('ten times 0.1 kg is exactly 1 kg (no floating point drift)', () => {
    const tenth = recipe('Porción', line('Queso', '0.1', 'Kilogramo'));
    const meals = Array.from({ length: 10 }, (_, index) =>
      meal(tenth.uid, `2026-12-${String(index + 1).padStart(2, '0')}`),
    );

    const lines = build([tenth], meals);

    expect(lines[0]?.quantity).toEqual({ num: 1, den: 1 });
    expect(read(lines)).toEqual(['1 kg de queso']);
  });

  it('a mixed total that is not a round decimal keeps its exact fraction', () => {
    const lines = build([
      recipe('A', line('Leche', '1/3', 'Taza')),
      recipe('B', line('Leche', '100', 'Mililitro')),
    ]);

    // 80 ml + 100 ml
    expect(lines[0]?.quantity).toEqual({ num: 180, den: 1 });
  });

  it('a recipe planned for three meals counts three times', () => {
    const sopa = recipe('Sopa', line('Jitomate', '2', 'Pieza'));

    const lines = build(
      [sopa],
      [
        meal(sopa.uid, '2026-12-07', 'comida'),
        meal(sopa.uid, '2026-12-07', 'cena'),
        meal(sopa.uid, '2026-12-08', 'comida'),
      ],
    );

    expect(read(lines)).toEqual(['6 piezas de jitomate']);
    expect(lines[0]?.sources).toHaveLength(3);
  });

  it('two complementos of the same day are two sources and both count', () => {
    const salsa = recipe('Salsa', line('Jitomate', '1', 'Pieza'));
    const guac = recipe('Guacamole', line('Jitomate', '1', 'Pieza'));

    const lines = build(
      [salsa, guac],
      [
        { date: '2026-12-07', mealType: 'complemento', recipeUid: salsa.uid },
        { date: '2026-12-07', mealType: 'complemento', recipeUid: guac.uid },
        // The same recipe twice on one day also counts twice.
        { date: '2026-12-08', mealType: 'complemento', recipeUid: salsa.uid },
        { date: '2026-12-08', mealType: 'complemento', recipeUid: salsa.uid },
      ],
    );

    expect(read(lines)).toEqual(['4 piezas de jitomate']);
    expect(lines[0]?.sources).toHaveLength(4);
  });

  it('amounts are taken as written, whatever the servings of the recipe (Q-02)', () => {
    const family = { ...recipe('Arroz', line('Arroz', '2', 'Taza')), servings: 12 };

    expect(read(build([family]))).toEqual(['2 tazas de arroz']);
  });
});

describe('buildShoppingList: what does not add up', () => {
  it('units of different families are separate rows: 500 g de pollo and 2 piezas de pollo', () => {
    const lines = build([
      recipe('Mole', line('Pollo', '500', 'Gramo')),
      recipe('Caldo', line('Pollo', '2', 'Pieza')),
    ]);

    expect(read(lines)).toEqual(['500 g de pollo', '2 piezas de pollo']);
    expect(new Set(lines.map((item) => item.key)).size).toBe(2);
  });

  it('units that do not convert only add up with the very same unit', () => {
    expect(
      read(
        build([
          recipe('A', line('Atún', '1', 'Lata'), line('Atún', '1', 'Paquete')),
          recipe('B', line('Atún', '2', 'Lata')),
        ]),
      ),
    ).toEqual(['3 latas de atún', '1 paquete de atún']);
  });

  it('a custom unit never converts and reads in lower case', () => {
    const jam: ShoppingIngredientLine = {
      ingredientUid: 'ing-mermelada',
      ingredientName: 'Mermelada',
      quantity: { num: 1, den: 1, text: '1' },
      unitUid: TARRO.uid,
      unitName: 'Tarro',
      unitNamePlural: 'Tarros',
    };

    expect(read(build([recipe('A', jam), recipe('B', jam)]))).toEqual(['2 tarros de mermelada']);
  });

  it('a unit the device no longer has is kept apart and named as the recipe wrote it', () => {
    const odd: ShoppingIngredientLine = {
      ingredientUid: 'ing-chile',
      ingredientName: 'Chile',
      quantity: { num: 3, den: 1, text: '3' },
      unitUid: 'unit-gone',
      unitName: 'Costal',
      unitNamePlural: 'Costales',
    };

    const lines = build([recipe('A', odd, line('Chile', '2', 'Pieza'))]);

    expect(read(lines)).toEqual(['3 costales de chile', '2 piezas de chile']);
    expect(lines[0]?.unitUid).toBe('unit-gone');
  });
});

describe('buildShoppingList: stores', () => {
  it('the same ingredient in two stores is one row per store', () => {
    const lines = build([
      recipe('A', line('Jitomate', '1', 'Kilogramo', SUPER.uid)),
      recipe('B', line('Jitomate', '500', 'Gramo', MERCADO.uid)),
      recipe('C', line('Jitomate', '500', 'Gramo', MERCADO.uid)),
    ]);

    expect(lines.map((item) => [item.storeName, describeShoppingItem(item).full])).toEqual([
      ['Mercado', '1 kg de jitomate'],
      ['Súper', '1 kg de jitomate'],
    ]);
  });

  it('without a store, or with a store that was deleted, the row goes to "Sin asignar"', () => {
    const lines = build([
      recipe('A', line('Sal', '1', 'Pizca')),
      recipe('B', line('Sal', '1', 'Pizca', 'store-deleted')),
      recipe('C', line('Sal', '1', 'Pizca', SUPER.uid)),
    ]);

    expect(lines).toMatchObject([
      { storeUid: SUPER.uid, storeName: 'Súper', quantity: { num: 1, den: 1 } },
      // The two without a usable store are one product.
      { storeUid: null, storeName: null, quantity: { num: 2, den: 1 } },
    ]);
  });

  it('the name of the store is the one it has now, not a copy kept by the recipe', () => {
    const lines = build(
      [
        recipe('A', {
          ...line('Sal', '1', 'Pizca', SUPER.uid),
          storeName: 'Nombre viejo',
        } as never),
      ],
      undefined,
      [{ uid: SUPER.uid, name: 'Súper del centro' }],
    );

    expect(lines[0]?.storeName).toBe('Súper del centro');
  });

  it('orders stores alphabetically (es), "Sin asignar" last, products alphabetically inside', () => {
    const lines = build([
      recipe(
        'A',
        line('Zanahoria', '1', 'Pieza'),
        line('Ajo', '1', 'Cabeza'),
        line('Ñame', '1', 'Pieza', SUPER.uid),
        line('Nopal', '1', 'Pieza', SUPER.uid),
        line('Ostión', '1', 'Lata', SUPER.uid),
        line('Élote', '1', 'Pieza', MERCADO.uid),
        line('Durazno', '1', 'Pieza', MERCADO.uid),
        line('Frijol', '1', 'Bolsa', ABARROTES.uid),
      ),
    ]);

    expect(
      lines.map((item) => `${item.storeName ?? 'Sin asignar'}: ${item.ingredientName}`),
    ).toEqual([
      'abarrotes Lupita: Frijol',
      'Mercado: Durazno',
      'Mercado: Élote',
      'Súper: Nopal',
      'Súper: Ñame',
      'Súper: Ostión',
      'Sin asignar: Ajo',
      'Sin asignar: Zanahoria',
    ]);
    expect(lines.map((item) => item.sortOrder)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
  });

  it('groupShoppingItemsByStore gives one group per store with "Sin asignar" at the end', () => {
    const lines = build([
      recipe(
        'A',
        line('Ajo', '1', 'Cabeza'),
        line('Nopal', '1', 'Pieza', SUPER.uid),
        line('Durazno', '1', 'Pieza', MERCADO.uid),
        line('Élote', '1', 'Pieza', MERCADO.uid),
      ),
    ]);

    expect(
      groupShoppingItemsByStore(lines.slice().reverse()).map((group) => [
        group.storeName,
        group.items.map((item) => item.ingredientName),
      ]),
    ).toEqual([
      ['Mercado', ['Durazno', 'Élote']],
      ['Súper', ['Nopal']],
      [null, ['Ajo']],
    ]);
  });
});

describe('buildShoppingList: origins and robustness', () => {
  it('every row keeps its origins: recipe, date, meal and the amount as written', () => {
    const atole = recipe('Atole', line('Leche', '1 1/2', 'Taza'));
    const licuado = recipe('Licuado', line('Leche', '500', 'Mililitro'));

    const lines = build(
      [atole, licuado],
      [meal(licuado.uid, '2026-12-08', 'desayuno'), meal(atole.uid, '2026-12-07', 'cena')],
    );

    expect(lines[0]?.sources).toEqual([
      {
        recipeUid: atole.uid,
        recipeName: 'Atole',
        date: '2026-12-07',
        mealType: 'cena',
        quantityText: '1 1/2',
        unitName: 'tazas',
      },
      {
        recipeUid: licuado.uid,
        recipeName: 'Licuado',
        date: '2026-12-08',
        mealType: 'desayuno',
        quantityText: '500',
        unitName: 'ml',
      },
    ]);
  });

  it('empty slots and recipes that are not on the device are skipped without failing', () => {
    const sopa = recipe('Sopa', line('Fideo', '1', 'Paquete'));

    const lines = build([sopa], [meal(null), meal('recipe-gone'), meal(sopa.uid)]);

    expect(read(lines)).toEqual(['1 paquete de fideo']);
  });

  it('a plan without recipes gives an empty list', () => {
    expect(build([], [meal(null), meal(null)])).toEqual([]);
    expect(build([recipe('Agua')])).toEqual([]);
  });

  it('a line with a broken amount is ignored instead of poisoning the total', () => {
    const broken = { ...line('Sal', '1', 'Pizca'), quantity: { num: 0, den: 0, text: '' } };

    expect(read(build([recipe('A', broken, line('Sal', '2', 'Pizca'))]))).toEqual([
      '2 pizcas de sal',
    ]);
  });

  it('keeps at most the allowed number of origins while the total counts every line', () => {
    const many = recipe(
      'Banquete',
      ...Array.from({ length: SHOPPING_LIST_LIMITS.sourcesMax + 5 }, () =>
        line('Sal', '1', 'Pizca'),
      ),
    );

    const [sal] = build([many]);

    expect(sal?.sources).toHaveLength(SHOPPING_LIST_LIMITS.sourcesMax);
    expect(sal?.quantity).toEqual({ num: SHOPPING_LIST_LIMITS.sourcesMax + 5, den: 1 });
  });

  it('is deterministic: the same plan gives the same list, keys included', () => {
    const recipes = [
      recipe('A', line('Leche', '1', 'Taza'), line('Pollo', '500', 'Gramo', SUPER.uid)),
      recipe('B', line('Leche', '500', 'Mililitro'), line('Pollo', '2', 'Pieza')),
    ];

    expect(build(recipes)).toEqual(build(recipes));
  });
});

describe('reading a product', () => {
  it('formatShoppingQuantity: decimals for metric units, kitchen fractions for the rest', () => {
    const kg = unit('Kilogramo').uid;
    const piece = unit('Pieza').uid;

    expect(formatShoppingQuantity({ num: 3, den: 2 }, kg)).toBe('1.5');
    expect(formatShoppingQuantity({ num: 1234, den: 1000 }, kg)).toBe('1.234');
    expect(formatShoppingQuantity({ num: 1000, den: 3 }, unit('Gramo').uid)).toBe('333.333');
    expect(formatShoppingQuantity({ num: 2000, den: 3 }, unit('Gramo').uid)).toBe('666.667');
    expect(formatShoppingQuantity({ num: 4, den: 2 }, kg)).toBe('2');
    expect(formatShoppingQuantity({ num: 3, den: 2 }, piece)).toBe('1 1/2');
    expect(formatShoppingQuantity({ num: 1, den: 3 }, piece)).toBe('1/3');
    expect(formatShoppingQuantity({ num: 7, den: 40 }, piece)).toBe('0.175');
    expect(formatShoppingQuantity({ num: 5, den: 2 })).toBe('2 1/2');
  });

  it('shoppingUnitLabel: abbreviation first, otherwise the name in lower case and in number', () => {
    expect(shoppingUnitLabel(unit('Kilogramo'), { num: 2, den: 1 })).toBe('kg');
    expect(shoppingUnitLabel(unit('Taza'), { num: 1, den: 1 })).toBe('taza');
    expect(shoppingUnitLabel(unit('Taza'), { num: 2, den: 2 })).toBe('taza');
    expect(shoppingUnitLabel(unit('Taza'), { num: 1, den: 2 })).toBe('tazas');
    expect(shoppingUnitLabel(unit('Cucharada'), { num: 2, den: 1 })).toBe('cda');
    // "pza" is not used: counts read by name.
    expect(shoppingUnitLabel(unit('Pieza'), { num: 2, den: 1 })).toBe('piezas');
    expect(shoppingUnitLabel({ name: 'Tarro' }, { num: 3, den: 1 })).toBe('tarro');
  });

  it('describeShoppingItem gives the amount, the ingredient and the whole name', () => {
    expect(
      describeShoppingItem({
        quantity: { num: 2, den: 1 },
        unitUid: unit('Kilogramo').uid,
        unitName: 'kg',
        ingredientName: 'Pechuga de Pollo',
      }),
    ).toEqual({
      amount: '2 kg',
      ingredient: 'de pechuga de pollo',
      full: '2 kg de pechuga de pollo',
    });
  });
});

describe('reconcileShoppingList', () => {
  let counter = 0;
  const newId = () => `new-${(counter += 1)}`;
  const first = (lines: readonly ShoppingListLine[]): ShoppingListItemState[] =>
    reconcileShoppingList({ previous: [], lines, units: UNITS, newId });
  const mark = (item: ShoppingListItemState, checkedAt = '2026-12-07T10:00:00.000Z') => ({
    ...item,
    checked: true,
    checkedAt,
  });
  const named = (items: readonly ShoppingListItemState[], ingredient: string) => {
    const found = items.find((item) => item.ingredientName === ingredient);
    if (!found) throw new Error(`No ${ingredient} in the list`);
    return found;
  };

  it('a new list has a fresh uid per product and nothing marked', () => {
    const items = first(
      build([recipe('A', line('Leche', '1', 'Litro'), line('Pan', '1', 'Pieza'))]),
    );

    expect(new Set(items.map((item) => item.uid)).size).toBe(2);
    expect(items.every((item) => !item.checked && item.checkedAt === null)).toBe(true);
    expect(items[0]).not.toHaveProperty('key');
  });

  it('keeps uid and mark of a product whose amount did not change', () => {
    const before = first(
      build([recipe('A', line('Leche', '1', 'Litro'), line('Pan', '1', 'Pieza'))]),
    ).map((item) => mark(item));

    const after = reconcileShoppingList({
      previous: before,
      // Another recipe replaces the first one and needs the same milk, plus eggs.
      lines: build([recipe('B', line('Leche', '1000', 'Mililitro'), line('Huevo', '2', 'Pieza'))]),
      units: UNITS,
      newId,
    });

    const milk = named(after, 'Leche');
    expect(milk).toMatchObject({
      uid: named(before, 'Leche').uid,
      checked: true,
      checkedAt: '2026-12-07T10:00:00.000Z',
    });
    // What it says follows the new plan.
    expect(milk.sources).toMatchObject([{ recipeName: 'B', quantityText: '1000', unitName: 'ml' }]);
    expect(named(after, 'Huevo')).toMatchObject({ checked: false, checkedAt: null });
    expect(after.some((item) => item.ingredientName === 'Pan')).toBe(false);
  });

  it('a product whose amount changed comes back unmarked and with a new uid', () => {
    const before = first(build([recipe('A', line('Leche', '1', 'Litro'))])).map((item) =>
      mark(item),
    );

    const after = reconcileShoppingList({
      previous: before,
      lines: build([
        recipe('A', line('Leche', '1', 'Litro')),
        recipe('B', line('Leche', '1', 'Taza')),
      ]),
      units: UNITS,
      newId,
    });

    expect(after).toHaveLength(1);
    expect(after[0]).toMatchObject({
      checked: false,
      checkedAt: null,
      quantity: { num: 31, den: 25 },
    });
    expect(after[0]?.uid).not.toBe(before[0]?.uid);
  });

  it('the same amount shown in another unit is still the same product (3 tazas = 720 ml)', () => {
    const before = first(build([recipe('A', line('Leche', '3', 'Taza'))])).map((item) =>
      mark(item),
    );
    expect(before[0]?.unitName).toBe('tazas');

    const after = reconcileShoppingList({
      previous: before,
      lines: build([recipe('A', line('Leche', '2', 'Taza'), line('Leche', '240', 'Mililitro'))]),
      units: UNITS,
      newId,
    });

    expect(after[0]).toMatchObject({ uid: before[0]?.uid, checked: true, unitName: 'ml' });
  });

  it('the same ingredient in another store, or in another family of units, is another product', () => {
    const before = first(build([recipe('A', line('Pollo', '500', 'Gramo', SUPER.uid))])).map(
      (item) => mark(item),
    );

    const moved = reconcileShoppingList({
      previous: before,
      lines: build([recipe('A', line('Pollo', '500', 'Gramo', MERCADO.uid))]),
      units: UNITS,
      newId,
    });
    const pieces = reconcileShoppingList({
      previous: before,
      lines: build([recipe('A', line('Pollo', '500', 'Pieza', SUPER.uid))]),
      units: UNITS,
      newId,
    });

    expect(moved[0]).toMatchObject({ checked: false, storeName: 'Mercado' });
    expect(moved[0]?.uid).not.toBe(before[0]?.uid);
    expect(pieces[0]).toMatchObject({ checked: false });
    expect(pieces[0]?.uid).not.toBe(before[0]?.uid);
  });

  it('a product whose store was deleted moves to "Sin asignar" as a new, unmarked product', () => {
    const recipes = [recipe('A', line('Pollo', '500', 'Gramo', SUPER.uid))];
    const before = first(build(recipes)).map((item) => mark(item));

    const after = reconcileShoppingList({
      previous: before,
      lines: build(recipes, undefined, [MERCADO]),
      units: UNITS,
      newId,
    });

    expect(after[0]).toMatchObject({ storeUid: null, storeName: null, checked: false });
  });

  it('an unmarked product that does not change keeps its uid too', () => {
    const recipes = [recipe('A', line('Pollo', '500', 'Gramo'))];
    const before = first(build(recipes));

    const after = reconcileShoppingList({
      previous: before,
      lines: build(recipes),
      units: UNITS,
      newId,
    });

    expect(after).toEqual(before);
  });

  it('shoppingProductKey of a stored product equals the key of the line it came from', () => {
    const lines = build([
      recipe('A', line('Leche', '1', 'Taza'), line('Atún', '1', 'Lata', SUPER.uid)),
      recipe('B', line('Leche', '500', 'Mililitro')),
    ]);
    const items = first(lines);

    expect(items.map((item) => shoppingProductKey(item, UNITS))).toEqual(
      lines.map((item) => item.key),
    );
  });
});

describe('shoppingListIsCurrent', () => {
  let next = 0;
  const stored = (recipes: ShoppingRecipe[]) =>
    reconcileShoppingList({
      previous: [],
      lines: build(recipes),
      units: UNITS,
      newId: () => `stored-${(next += 1)}`,
    });

  it('is true for the list the plan generates now, whatever is marked', () => {
    const recipes = [recipe('A', line('Leche', '1', 'Litro'), line('Pan', '2', 'Pieza'))];
    const items = stored(recipes).map((item) => ({ ...item, checked: true, checkedAt: 'x' }));

    expect(shoppingListIsCurrent(items, build(recipes), UNITS)).toBe(true);
  });

  it('is false when an amount, a product, a name or an origin changed', () => {
    const items = stored([recipe('A', line('Leche', '1', 'Litro'), line('Pan', '2', 'Pieza'))]);
    const current = (recipes: ShoppingRecipe[]) =>
      shoppingListIsCurrent(items, build(recipes), UNITS);

    expect(current([recipe('A', line('Leche', '2', 'Litro'), line('Pan', '2', 'Pieza'))])).toBe(
      false,
    );
    expect(current([recipe('A', line('Leche', '1', 'Litro'))])).toBe(false);
    expect(
      current([
        recipe(
          'A',
          line('Leche', '1', 'Litro'),
          line('Pan', '2', 'Pieza'),
          line('Sal', '1', 'Pizca'),
        ),
      ]),
    ).toBe(false);
    // The recipe was renamed: the origins say something else now.
    expect(
      current([
        { ...recipe('A', line('Leche', '1', 'Litro'), line('Pan', '2', 'Pieza')), name: 'Otra' },
      ]),
    ).toBe(false);
    expect(
      current([recipe('A', line('Leche', '1', 'Litro', SUPER.uid), line('Pan', '2', 'Pieza'))]),
    ).toBe(false);
  });
});

describe('mergeShoppingMarks', () => {
  const base = (): ShoppingListItemState[] =>
    reconcileShoppingList({
      previous: [],
      lines: build([recipe('A', line('Leche', '1', 'Litro'), line('Pan', '2', 'Pieza'))]),
      units: UNITS,
      newId: (() => {
        let next = 0;
        return () => `base-${(next += 1)}`;
      })(),
    });

  it('takes the more recent mark of each product, by uid', () => {
    const mine = base().map((item) => ({
      ...item,
      checked: true,
      checkedAt: '2026-12-07T10:00:00.000Z',
    }));
    const theirs = base().map((item, index) => ({
      ...item,
      checked: false,
      checkedAt: index === 0 ? '2026-12-07T11:00:00.000Z' : '2026-12-07T09:00:00.000Z',
    }));

    expect(mergeShoppingMarks(mine, theirs, UNITS)).toMatchObject([
      { checked: false, checkedAt: '2026-12-07T11:00:00.000Z' },
      { checked: true, checkedAt: '2026-12-07T10:00:00.000Z' },
    ]);
  });

  it('a mark beats no mark, and matches by product when the uid differs', () => {
    const mine = base();
    const theirs = base().map((item) => ({
      ...item,
      uid: `other-${item.uid}`,
      checked: true,
      checkedAt: '2026-12-07T09:00:00.000Z',
    }));

    const merged = mergeShoppingMarks(mine, theirs, UNITS);

    expect(merged.map((item) => item.uid)).toEqual(mine.map((item) => item.uid));
    expect(merged.every((item) => item.checked)).toBe(true);
  });

  it('ignores the mark of a product whose amount is different', () => {
    const mine = base();
    const theirs = mine.map((item) => ({
      ...item,
      quantity: { num: item.quantity.num + 1, den: item.quantity.den },
      checked: true,
      checkedAt: '2026-12-07T09:00:00.000Z',
    }));

    expect(mergeShoppingMarks(mine, theirs, UNITS).some((item) => item.checked)).toBe(false);
  });
});

describe('pantry review: products added by hand and "Ya lo tengo"', () => {
  let counter = 0;
  const newId = () => `id-${(counter += 1)}`;
  const regenerate = (previous: ShoppingListItemState[], recipes: ShoppingRecipe[]) =>
    reconcileShoppingList({ previous, lines: build(recipes), units: UNITS, newId });
  const named = (items: readonly ShoppingListItemState[], ingredient: string, manual = false) => {
    const found = items.find(
      (item) => item.ingredientName === ingredient && (item.origin === 'manual') === manual,
    );
    if (!found) throw new Error(`No ${ingredient} in the list`);
    return found;
  };
  /** 50 g of pepper added by hand, in no store. */
  const pepper = (overrides: Partial<ShoppingListItemState> = {}): ShoppingListItemState => ({
    uid: 'manual-pimienta',
    ingredientUid: 'ing-pimienta',
    ingredientName: 'Pimienta',
    quantity: { num: 50, den: 1 },
    unitUid: unit('Gramo').uid,
    unitName: 'g',
    storeUid: null,
    storeName: null,
    sources: [],
    origin: 'manual',
    excluded: false,
    checked: false,
    checkedAt: null,
    sortOrder: 99,
    ...overrides,
  });
  // The example of the request: 6 eggs, 1 l of oil and 1/2 kg of ham.
  const omelette = recipe(
    'Omelette',
    line('Huevo', '6', 'Pieza'),
    line('Aceite', '1', 'Litro'),
    line('Jamón', '1/2', 'Kilogramo', SUPER.uid),
  );

  it('a list from the recipes says so for every product, and nothing is excluded', () => {
    const items = regenerate([], [omelette]);

    expect(items.every((item) => item.origin === 'recipes' && !item.excluded)).toBe(true);
  });

  it('"Ya lo tengo" stays when the list is generated again, also if the amount changed', () => {
    const before = regenerate([], [omelette]).map((item) =>
      item.ingredientName === 'Aceite' ? { ...item, excluded: true } : item,
    );

    const same = regenerate(before, [omelette]);
    expect(named(same, 'Aceite')).toMatchObject({
      uid: named(before, 'Aceite').uid,
      excluded: true,
    });

    // Another recipe needs more oil: it is a new product (new uid, no mark)
    // but the user still has oil at home.
    const more = regenerate(before, [
      omelette,
      recipe('Papas', line('Aceite', '250', 'Mililitro')),
    ]);
    expect(named(more, 'Aceite')).toMatchObject({
      excluded: true,
      checked: false,
      quantity: { num: 5, den: 4 },
    });
    expect(named(more, 'Aceite').uid).not.toBe(named(before, 'Aceite').uid);
    expect(named(more, 'Huevo').excluded).toBe(false);
  });

  it('a product that is excluded and then no longer needed goes away; if it comes back, it is not excluded', () => {
    const before = regenerate([], [omelette]).map((item) =>
      item.ingredientName === 'Aceite' ? { ...item, excluded: true } : item,
    );
    const without = regenerate(before, [recipe('Huevos', line('Huevo', '6', 'Pieza'))]);
    expect(without.map((item) => item.ingredientName)).toEqual(['Huevo']);

    expect(named(regenerate(without, [omelette]), 'Aceite').excluded).toBe(false);
  });

  it('a product added by hand survives every regeneration as it is, mark included', () => {
    const added = pepper({ checked: true, checkedAt: '2026-12-07T10:00:00.000Z' });
    const before = [...regenerate([], [omelette]), added];

    const after = regenerate(before, [recipe('Huevos', line('Huevo', '12', 'Pieza'))]);

    expect(named(after, 'Pimienta', true)).toEqual({ ...added, sortOrder: 1 });
    expect(after.map((item) => item.ingredientName)).toEqual(['Huevo', 'Pimienta']);
    // Without recipes at all it is still there.
    expect(regenerate(after, []).map((item) => item.uid)).toEqual([added.uid]);
  });

  it('a product added by hand that the recipes also need is a separate row', () => {
    const before = [
      ...regenerate([], [omelette]),
      pepper({
        ingredientName: 'Huevo',
        ingredientUid: 'ing-huevo',
        quantity: { num: 2, den: 1 },
        unitUid: unit('Pieza').uid,
        unitName: 'piezas',
      }),
    ];

    const after = regenerate(before, [omelette]);
    const eggs = after.filter((item) => item.ingredientName === 'Huevo');

    expect(eggs.map((item) => [item.origin, describeShoppingItem(item).full])).toEqual([
      ['recipes', '6 piezas de huevo'],
      ['manual', '2 piezas de huevo'],
    ]);
    // The recipes' eggs keep their own uid: the manual row does not steal it.
    expect(named(after, 'Huevo').uid).toBe(named(before, 'Huevo').uid);
  });

  it('products added by hand go in their store, in name order, so stores stay together', () => {
    const list = [
      ...regenerate([], [omelette]),
      pepper({
        uid: 'm-azucar',
        ingredientName: 'Azúcar',
        storeUid: SUPER.uid,
        storeName: 'Súper',
      }),
    ];

    const ordered = orderShoppingItems(list);

    expect(ordered.map((item) => `${item.storeName ?? '-'} ${item.ingredientName}`)).toEqual([
      'Súper Azúcar',
      'Súper Jamón',
      '- Aceite',
      '- Huevo',
    ]);
    expect(ordered.map((item) => item.sortOrder)).toEqual([0, 1, 2, 3]);
    expect(groupShoppingItemsByStore(ordered).map((group) => group.storeName)).toEqual([
      'Súper',
      null,
    ]);
  });

  it('shoppingListIsCurrent ignores products added by hand and "Ya lo tengo"', () => {
    const items = [
      ...regenerate([], [omelette]).map((item) =>
        item.ingredientName === 'Aceite' ? { ...item, excluded: true } : item,
      ),
      pepper(),
    ];
    const ordered = orderShoppingItems(items);

    expect(shoppingListIsCurrent(ordered, build([omelette]), UNITS)).toBe(true);
    expect(
      shoppingListIsCurrent(
        ordered,
        build([omelette, recipe('Sal', line('Sal', '1', 'Pizca'))]),
        UNITS,
      ),
    ).toBe(false);
  });

  it('shoppingItemsToBuy leaves out what the user already has', () => {
    const items = regenerate([], [omelette]).map((item) =>
      item.ingredientName === 'Aceite' ? { ...item, excluded: true } : item,
    );

    expect(shoppingItemsToBuy(items).map((item) => item.ingredientName)).toEqual([
      'Jamón',
      'Huevo',
    ]);
  });

  it('mergeShoppingMarks matches a product added by hand only by its uid', () => {
    const mine = [pepper()];
    const theirs = [pepper({ uid: 'other', checked: true, checkedAt: '2026-12-07T10:00:00.000Z' })];

    expect(mergeShoppingMarks(mine, theirs, UNITS)[0]?.checked).toBe(false);
    expect(
      mergeShoppingMarks(mine, [{ ...theirs[0]!, uid: 'manual-pimienta' }], UNITS)[0]?.checked,
    ).toBe(true);
  });

  it('combineShoppingChoices: "Ya lo tengo" as this device says, products added on either side', () => {
    const theirs = [
      ...regenerate([], [omelette]).map((item) => ({ ...item, uid: `server-${item.uid}` })),
      pepper({ uid: 'theirs-sal', ingredientName: 'Sal' }),
    ];
    const mine = [
      ...regenerate([], [omelette]).map((item) =>
        item.ingredientName === 'Aceite' ? { ...item, excluded: true } : item,
      ),
      pepper(),
    ];

    const combined = combineShoppingChoices(theirs, mine, UNITS);

    expect(named(combined, 'Aceite')).toMatchObject({ excluded: true });
    expect(named(combined, 'Aceite').uid).toMatch(/^server-/);
    expect(combined.filter((item) => item.origin === 'manual').map((item) => item.uid)).toEqual([
      'theirs-sal',
      'manual-pimienta',
    ]);
    expect(combineShoppingChoices(mine, mine, UNITS)).toEqual(mine);
  });

  it('sameShoppingAmount: same ingredient and amount in any unit of the family and any store', () => {
    const grams = pepper();
    const kilos = pepper({
      quantity: { num: 1, den: 20 },
      unitUid: unit('Kilogramo').uid,
      storeUid: SUPER.uid,
      storeName: 'Súper',
    });

    expect(sameShoppingAmount(grams, kilos, UNITS)).toBe(true);
    expect(sameShoppingAmount(grams, pepper({ quantity: { num: 100, den: 1 } }), UNITS)).toBe(
      false,
    );
    expect(sameShoppingAmount(grams, pepper({ ingredientUid: 'ing-sal' }), UNITS)).toBe(false);
    expect(sameShoppingAmount(grams, pepper({ unitUid: unit('Pieza').uid }), UNITS)).toBe(false);
  });
});
