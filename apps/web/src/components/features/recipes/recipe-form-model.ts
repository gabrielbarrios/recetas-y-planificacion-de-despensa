import {
  QUANTITY_ERROR_MESSAGES,
  RECIPE_LIMITS,
  cleanText,
  parseQuantity,
  type RecipeCost,
  type RecipeDifficulty,
  type RecipeVisibility,
} from '@despensa/shared';
import {
  ingredientDataSchema,
  recipeDataSchema,
  storeDataSchema,
  unitDataSchema,
} from '@despensa/validation';
import type { ComboBoxValue, StepItem, SummaryItem } from '@/components/ui';
import type { CatalogRef, LocalRecipe, RecipeDraft } from '@/data';

export interface IngredientRowValues {
  /** Stable while the form is open; never saved. */
  id: string;
  ingredient: ComboBoxValue;
  /** As typed: "1 1/2". */
  quantity: string;
  unit: ComboBoxValue;
  store: ComboBoxValue;
}

export interface RecipeFormValues {
  name: string;
  visibility: RecipeVisibility;
  servings: number | null;
  mealTypes: string[];
  durationMinutes: number | null;
  /** '' = not set. */
  difficulty: RecipeDifficulty | '';
  cost: RecipeCost | '';
  ingredients: IngredientRowValues[];
  steps: StepItem[];
  /** YouTube link as typed; '' = no video. */
  videoUrl: string;
}

export type RowField = 'ingredient' | 'quantity' | 'unit' | 'store';

/** Field errors keyed the way the form shows them. */
export interface RecipeFormErrors {
  name?: string;
  servings?: string;
  mealTypes?: string;
  durationMinutes?: string;
  /** The list as a whole: "Agrega al menos un ingrediente." */
  ingredients?: string;
  rows: Array<Partial<Record<RowField, string>>>;
  steps?: string;
  stepTexts: Array<string | undefined>;
  videoUrl?: string;
}

const EMPTY: ComboBoxValue = { text: '', uid: null };

export function emptyRow(id: string): IngredientRowValues {
  return { id, ingredient: EMPTY, quantity: '', unit: EMPTY, store: EMPTY };
}

export function emptyRecipeForm(createId: () => string): RecipeFormValues {
  return {
    name: '',
    visibility: 'private',
    servings: 4,
    mealTypes: [],
    durationMinutes: null,
    difficulty: '',
    cost: '',
    ingredients: [emptyRow(createId())],
    steps: [{ id: createId(), text: '' }],
    videoUrl: '',
  };
}

/** Form values of a stored recipe. `liveStores` drops stores that were deleted. */
export function recipeToForm(
  recipe: LocalRecipe,
  createId: () => string,
  liveStores?: ReadonlySet<string>,
): RecipeFormValues {
  return {
    name: recipe.name,
    visibility: recipe.visibility,
    servings: recipe.servings,
    mealTypes: [...recipe.mealTypes],
    durationMinutes: recipe.durationMinutes,
    difficulty: recipe.difficulty ?? '',
    cost: recipe.cost ?? '',
    ingredients: recipe.ingredients.map((item) => {
      const hasStore =
        item.storeUid !== null &&
        item.storeName !== null &&
        (liveStores?.has(item.storeUid) ?? true);
      return {
        id: createId(),
        ingredient: { text: item.ingredientName, uid: item.ingredientUid },
        quantity: item.quantity.text,
        unit: { text: item.unitName, uid: item.unitUid },
        store: hasStore ? { text: item.storeName ?? '', uid: item.storeUid } : EMPTY,
      };
    }),
    steps: recipe.steps.map((step) => ({ id: createId(), text: step.text })),
    videoUrl: recipe.videoUrl ?? '',
  };
}

const videoUrlSchema = recipeDataSchema.shape.videoUrl;

/**
 * The YouTube link the way it will be saved (`https://www.youtube.com/watch?v=<id>`),
 * '' for no video, or the error the shared schema gives for anything else.
 */
export function checkVideoUrl(text: string): { value: string } | { error: string } {
  const parsed = videoUrlSchema.safeParse(text);
  if (parsed.success) return { value: parsed.data ?? '' };
  return { error: parsed.error.issues[0]?.message ?? 'Revisa el enlace del video.' };
}

// A reference the shared schema accepts; the real ones are resolved on save.
const PLACEHOLDER_UID = '00000000-0000-4000-8000-000000000000';

function firstIssue(result: { success: boolean; error?: { issues: Array<{ message: string }> } }) {
  return result.success ? undefined : result.error?.issues[0]?.message;
}

/** A row nobody has written anything in yet. */
function isBlankRow(row: IngredientRowValues): boolean {
  return (
    cleanText(row.ingredient.text) === '' &&
    row.quantity.trim() === '' &&
    cleanText(row.unit.text) === '' &&
    cleanText(row.store.text) === ''
  );
}

/** Rows that count: blank ones at the end of the list are ignored. */
export function meaningfulRows(rows: readonly IngredientRowValues[]): IngredientRowValues[] {
  const kept = rows.slice();
  while (kept.length > 1 && isBlankRow(kept[kept.length - 1] as IngredientRowValues)) kept.pop();
  return kept;
}

/**
 * Validates the form with the shared schemas (the same rules the server
 * applies) plus what only the form knows: names typed in the comboboxes.
 * Returns null when everything is fine.
 */
export function validateRecipeForm(values: RecipeFormValues): RecipeFormErrors | null {
  const rows = meaningfulRows(values.ingredients);
  const errors: RecipeFormErrors = { rows: rows.map(() => ({})), stepTexts: [] };
  let invalid = false;

  const candidate = {
    name: values.name,
    visibility: values.visibility,
    servings: values.servings ?? undefined,
    mealTypes: values.mealTypes,
    durationMinutes: values.durationMinutes,
    difficulty: values.difficulty || null,
    cost: values.cost || null,
    ingredients: rows.map(() => ({
      ingredientUid: PLACEHOLDER_UID,
      quantity: { num: 1, den: 1, text: '1' },
      unitUid: PLACEHOLDER_UID,
      storeUid: null,
    })),
    steps: values.steps.map((step) => ({ text: step.text })),
    videoUrl: values.videoUrl,
  };
  const parsed = recipeDataSchema.safeParse(candidate);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const [field, index, leaf] = issue.path;
      invalid = true;
      if (field === 'steps' && typeof index === 'number' && leaf === 'text') {
        errors.stepTexts[index] ??=
          cleanText(values.steps[index]?.text ?? '') === ''
            ? 'Describe este paso o elimínalo.'
            : issue.message;
      } else if (field === 'steps') errors.steps ??= issue.message;
      else if (field === 'ingredients') errors.ingredients ??= issue.message;
      else if (field === 'videoUrl') errors.videoUrl ??= issue.message;
      else if (
        field === 'name' ||
        field === 'servings' ||
        field === 'mealTypes' ||
        field === 'durationMinutes'
      ) {
        errors[field] ??= issue.message;
      }
    }
  }

  rows.forEach((row, index) => {
    const rowErrors = errors.rows[index] ?? {};
    const ingredient = cleanText(row.ingredient.text);
    if (ingredient === '') rowErrors.ingredient = 'Escribe el ingrediente.';
    else if (row.ingredient.uid === null) {
      rowErrors.ingredient = firstIssue(ingredientDataSchema.safeParse({ name: ingredient }));
    }

    const quantity = parseQuantity(row.quantity);
    if (!quantity.ok) rowErrors.quantity = QUANTITY_ERROR_MESSAGES[quantity.error];

    const unit = cleanText(row.unit.text);
    if (unit === '') rowErrors.unit = 'Elige o escribe la unidad.';
    else if (row.unit.uid === null) {
      rowErrors.unit = firstIssue(unitDataSchema.safeParse({ name: unit }));
    }

    const store = cleanText(row.store.text);
    if (store !== '' && row.store.uid === null) {
      rowErrors.store = firstIssue(storeDataSchema.safeParse({ name: store }));
    }

    errors.rows[index] = rowErrors;
    if (Object.values(rowErrors).some(Boolean)) invalid = true;
  });

  return invalid ? errors : null;
}

function reference(value: ComboBoxValue): CatalogRef {
  const name = cleanText(value.text);
  return value.uid ? { uid: value.uid, name } : { name };
}

/** The recipe to save. Only call it with values that passed `validateRecipeForm`. */
export function formToDraft(values: RecipeFormValues): RecipeDraft {
  return {
    name: values.name,
    visibility: values.visibility,
    servings: values.servings ?? RECIPE_LIMITS.servingsMin,
    mealTypes: values.mealTypes as RecipeDraft['mealTypes'],
    durationMinutes: values.durationMinutes,
    difficulty: values.difficulty || null,
    cost: values.cost || null,
    ingredients: meaningfulRows(values.ingredients).map((row) => {
      const quantity = parseQuantity(row.quantity);
      if (!quantity.ok) throw new Error('formToDraft() needs validated values.');
      return {
        ingredient: reference(row.ingredient),
        quantity: quantity.value,
        unit: reference(row.unit),
        store: cleanText(row.store.text) === '' ? null : reference(row.store),
      };
    }),
    steps: values.steps.map((step) => ({ text: step.text })),
    // The shared schema turns any accepted form into the canonical link on save.
    videoUrl: values.videoUrl.trim() || null,
  };
}

// ---------------------------------------------------------------------------
// Ids and summary
// ---------------------------------------------------------------------------

export const FIELD_IDS = {
  name: 'receta-nombre',
  servings: 'receta-raciones',
  mealTypes: 'receta-tipos',
  durationMinutes: 'receta-duracion',
  ingredients: 'receta-ingredientes',
  steps: 'receta-pasos',
  row: (index: number, field: RowField) => `receta-ingrediente-${index}-${field}`,
  step: (index: number) => `receta-paso-${index}`,
  videoUrl: 'receta-video',
} as const;

/** "Escribe una cantidad." → "escribe una cantidad" (after "Ingrediente 2: "). */
function asClause(message: string): string {
  const text = message.replace(/\.$/, '');
  return text.charAt(0).toLocaleLowerCase('es-MX') + text.slice(1);
}

const ROW_ORDER: RowField[] = ['quantity', 'unit', 'ingredient', 'store'];

/** Every error as a link for the summary, in the order the fields appear. */
export function summarize(errors: RecipeFormErrors | null): SummaryItem[] {
  if (!errors) return [];
  const items: SummaryItem[] = [];
  const add = (fieldId: string, message: string | undefined) => {
    if (message) items.push({ fieldId, message });
  };
  add(FIELD_IDS.name, errors.name);
  add(FIELD_IDS.servings, errors.servings);
  add(FIELD_IDS.mealTypes, errors.mealTypes);
  add(FIELD_IDS.durationMinutes, errors.durationMinutes);
  add(FIELD_IDS.ingredients, errors.ingredients);
  errors.rows.forEach((row, index) => {
    for (const field of ROW_ORDER) {
      const message = row[field];
      if (message)
        add(FIELD_IDS.row(index, field), `Ingrediente ${index + 1}: ${asClause(message)}`);
    }
  });
  add(FIELD_IDS.steps, errors.steps);
  errors.stepTexts.forEach((message, index) => {
    if (message) add(FIELD_IDS.step(index), `Paso ${index + 1}: ${asClause(message)}`);
  });
  add(FIELD_IDS.videoUrl, errors.videoUrl);
  return items;
}

/** Moves focus to a field of the summary; groups pass it to their first control. */
export function focusField(fieldId: string): void {
  const target = document.getElementById(fieldId);
  if (!target) return;
  const focusable = target.matches('input, textarea, button, select, [tabindex]')
    ? target
    : target.querySelector<HTMLElement>('input, textarea, button');
  focusable?.focus();
  if (typeof (focusable ?? target).scrollIntoView === 'function') {
    (focusable ?? target).scrollIntoView({ block: 'center' });
  }
}
