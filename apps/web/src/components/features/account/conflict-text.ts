import {
  COST_LABELS,
  DIFFICULTY_LABELS,
  VISIBILITY_LABELS,
  formatDuration,
  formatPlanRange,
  formatShortDay,
  unitLabel,
  type ConflictChoice,
  type ConflictKind,
  type EntityName,
  type PlanDate,
} from '@despensa/shared';

/** One line of a version as shown side by side: «Porciones: 4». */
export interface VersionField {
  key: string;
  label: string;
  /** A sentence, or a list (ingredients, steps, meals). */
  value: string | string[];
}

interface EntityWords {
  /** «Receta». */
  noun: string;
  /** «Esta receta». */
  thisOne: string;
  /** «la receta». */
  theOne: string;
}

const ENTITY_WORDS: Partial<Record<EntityName, EntityWords>> = {
  recipe: { noun: 'Receta', thisOne: 'Esta receta', theOne: 'la receta' },
  store: { noun: 'Tienda', thisOne: 'Esta tienda', theOne: 'la tienda' },
  'pantry-plan': { noun: 'Plan', thisOne: 'Este plan', theOne: 'el plan' },
  ingredient: { noun: 'Ingrediente', thisOne: 'Este ingrediente', theOne: 'el ingrediente' },
  unit: { noun: 'Unidad', thisOne: 'Esta unidad', theOne: 'la unidad' },
};

const FALLBACK: EntityWords = {
  noun: 'Elemento',
  thisOne: 'Este elemento',
  theOne: 'el elemento',
};

export function entityWords(entity: EntityName): EntityWords {
  return ENTITY_WORDS[entity] ?? FALLBACK;
}

type Row = Record<string, unknown>;

const isRow = (value: unknown): value is Row => typeof value === 'object' && value !== null;
const text = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() !== '' ? value : null;

/** Name of the record in either version; null when neither has one. */
export function conflictName(local: unknown, remote: unknown): string | null {
  return (
    (isRow(local) ? text(local.name) : null) ?? (isRow(remote) ? text(remote.name) : null) ?? null
  );
}

/** «Receta «Guacamole»»: the heading of a conflict. */
export function conflictTitle(entity: EntityName, name: string | null): string {
  const { noun } = entityWords(entity);
  return name ? `${noun} «${name}»` : noun;
}

/** What happened, in one sentence (OFFLINE_STRATEGY §7, DESIGN_SYSTEM §8.3). */
export function conflictSummary(entity: EntityName, kind: ConflictKind): string {
  const { thisOne } = entityWords(entity);
  if (kind === 'edited-here-deleted-there') {
    return `${thisOne} se eliminó en otro dispositivo, y aquí tiene cambios sin enviar. Elige qué hacer.`;
  }
  if (kind === 'deleted-here-edited-there') {
    const pronoun = thisOne.startsWith('Este') ? 'lo' : 'la';
    return `${thisOne} se modificó en otro dispositivo después de que ${pronoun} eliminaste aquí. Elige qué hacer.`;
  }
  return `${thisOne} cambió en otro dispositivo. Elige qué versión conservar.`;
}

/** Label of each choice for a kind of conflict, exactly as OFFLINE_STRATEGY §7 names them. */
export function choiceLabel(kind: ConflictKind, choice: ConflictChoice): string {
  if (choice === 'keep-both') return 'Conservar ambas';
  if (kind === 'edited-here-deleted-there') {
    return choice === 'keep-mine' ? 'Restaurar con mis cambios' : 'Aceptar la eliminación';
  }
  if (kind === 'deleted-here-edited-there') {
    return choice === 'keep-mine' ? 'Eliminar de todos modos' : 'Conservar';
  }
  return choice === 'keep-mine' ? 'Conservar la mía' : 'Conservar la del otro dispositivo';
}

/** Choices that throw work away for good: they ask before doing it. */
export function isDestructiveChoice(kind: ConflictKind, choice: ConflictChoice): boolean {
  if (choice === 'keep-both') return false;
  if (kind === 'deleted-here-edited-there') return choice === 'keep-mine';
  return choice === 'keep-theirs';
}

export interface ChoiceConfirmation {
  title: string;
  body: string;
  confirmLabel: string;
  confirmingLabel: string;
}

/** The question asked before a destructive choice. */
export function choiceConfirmation(
  entity: EntityName,
  kind: ConflictKind,
  name: string | null,
): ChoiceConfirmation {
  const { theOne } = entityWords(entity);
  const named = name ? `«${name}»` : theOne;
  if (kind === 'edited-here-deleted-there') {
    return {
      title: `¿Aceptar la eliminación de ${named}?`,
      body: 'Se borrará también de este dispositivo, junto con los cambios que hiciste aquí.',
      confirmLabel: 'Aceptar la eliminación',
      confirmingLabel: 'Eliminando…',
    };
  }
  if (kind === 'deleted-here-edited-there') {
    return {
      title: `¿Eliminar ${named} de todos modos?`,
      body: 'Se eliminará de tu cuenta y de todos tus dispositivos, con los cambios hechos en el otro dispositivo.',
      confirmLabel: 'Eliminar de todos modos',
      confirmingLabel: 'Eliminando…',
    };
  }
  return {
    title: `¿Descartar tu versión de ${named}?`,
    body: 'Se conservará la versión del otro dispositivo. Los cambios que hiciste en este dispositivo se perderán.',
    confirmLabel: 'Descartar mi versión',
    confirmingLabel: 'Descartando…',
  };
}

/** What the toast says once a choice has been applied. */
export function choiceDone(kind: ConflictKind, choice: ConflictChoice): string {
  if (choice === 'keep-both') {
    return 'Se conservaron las dos. La tuya quedó como una receta nueva.';
  }
  if (kind === 'edited-here-deleted-there') {
    return choice === 'keep-mine'
      ? 'Se restauró con tus cambios. Se enviará al sincronizar.'
      : 'Eliminación aceptada';
  }
  if (kind === 'deleted-here-edited-there') {
    return choice === 'keep-mine'
      ? 'Se eliminará de tu cuenta al sincronizar.'
      : 'Se conservó la versión del otro dispositivo';
  }
  return choice === 'keep-mine'
    ? 'Se conservó tu versión. Se enviará al sincronizar.'
    : 'Se conservó la versión del otro dispositivo';
}

// ---------------------------------------------------------------------------
// Versions side by side
// ---------------------------------------------------------------------------

export type MealTypeNames = ReadonlyMap<string, string>;

function recipeFields(recipe: Row, mealTypes: MealTypeNames): VersionField[] {
  const fields: VersionField[] = [];
  const push = (key: string, label: string, value: string | string[] | null) => {
    if (value !== null) fields.push({ key, label, value });
  };
  push('name', 'Nombre', text(recipe.name));
  const visibility = recipe.visibility as keyof typeof VISIBILITY_LABELS;
  push('visibility', 'Visibilidad', VISIBILITY_LABELS[visibility] ?? null);
  push('servings', 'Porciones', typeof recipe.servings === 'number' ? `${recipe.servings}` : null);
  push(
    'mealTypes',
    'Tipos de comida',
    Array.isArray(recipe.mealTypes)
      ? recipe.mealTypes.map((key) => mealTypes.get(String(key)) ?? String(key)).join(', ')
      : null,
  );
  push(
    'durationMinutes',
    'Tiempo',
    typeof recipe.durationMinutes === 'number'
      ? formatDuration(recipe.durationMinutes)
      : 'Sin indicar',
  );
  const difficulty = recipe.difficulty as keyof typeof DIFFICULTY_LABELS;
  push('difficulty', 'Dificultad', DIFFICULTY_LABELS[difficulty] ?? 'Sin indicar');
  const cost = recipe.cost as keyof typeof COST_LABELS;
  push('cost', 'Costo', COST_LABELS[cost]?.name ?? 'Sin indicar');
  if (Array.isArray(recipe.ingredients)) {
    push(
      'ingredients',
      'Ingredientes',
      recipe.ingredients.filter(isRow).map((item) => {
        const quantity = isRow(item.quantity) ? item.quantity : {};
        const unitName = text(item.unitName);
        const unit =
          unitName && typeof quantity.num === 'number' && typeof quantity.den === 'number'
            ? unitLabel(
                { name: unitName, namePlural: text(item.unitNamePlural) },
                quantity as never,
              ).toLocaleLowerCase('es-MX')
            : (unitName ?? '');
        const store = text(item.storeName);
        const line = [text(quantity.text) ?? '', unit, text(item.ingredientName) ?? '']
          .filter((part) => part !== '')
          .join(' ');
        return store ? `${line} (${store})` : line;
      }),
    );
  }
  if (Array.isArray(recipe.steps)) {
    push(
      'steps',
      'Pasos',
      recipe.steps.filter(isRow).map((step) => text(step.text) ?? ''),
    );
  }
  // Versions stored before videos existed have no field at all: same as no video.
  push('videoUrl', 'Video', text(recipe.videoUrl) ?? 'Sin video');
  return fields;
}

function planFields(plan: Row, mealTypes: MealTypeNames): VersionField[] {
  const fields: VersionField[] = [];
  const name = text(plan.name);
  if (name) fields.push({ key: 'name', label: 'Nombre', value: name });
  const start = text(plan.startDate);
  const end = text(plan.endDate);
  if (start && end) {
    fields.push({
      key: 'dates',
      label: 'Fechas',
      value: formatPlanRange(start as PlanDate, end as PlanDate),
    });
  }
  if (Array.isArray(plan.meals)) {
    fields.push({
      key: 'meals',
      label: 'Comidas',
      value: plan.meals.filter(isRow).map((meal) => {
        const day = text(meal.date) ? formatShortDay(meal.date as PlanDate) : '';
        const mealType = mealTypes.get(String(meal.mealType)) ?? String(meal.mealType);
        const recipe = meal.recipeUid === null ? 'sin receta' : (text(meal.recipeName) ?? 'receta');
        return `${day}, ${mealType}: ${recipe}`;
      }),
    });
  }
  return fields;
}

/** The content of one version as label and value pairs the user can compare. */
export function describeVersion(
  entity: EntityName,
  record: unknown,
  mealTypes: MealTypeNames,
): VersionField[] {
  if (!isRow(record)) return [];
  if (entity === 'recipe') return recipeFields(record, mealTypes);
  if (entity === 'pantry-plan') return planFields(record, mealTypes);
  const fields: VersionField[] = [];
  const name = text(record.name);
  if (name) fields.push({ key: 'name', label: 'Nombre', value: name });
  if (entity === 'store') {
    fields.push({
      key: 'description',
      label: 'Descripción',
      value: text(record.description) ?? 'Sin descripción',
    });
  }
  return fields;
}

/** Keys of the fields that read differently in the two versions. */
export function differingKeys(mine: VersionField[], theirs: VersionField[]): Set<string> {
  const other = new Map(theirs.map((field) => [field.key, JSON.stringify(field.value)]));
  const mineKeys = new Set(mine.map((field) => field.key));
  const differing = new Set<string>();
  for (const field of mine) {
    if (other.get(field.key) !== JSON.stringify(field.value)) differing.add(field.key);
  }
  for (const field of theirs) if (!mineKeys.has(field.key)) differing.add(field.key);
  return differing;
}
