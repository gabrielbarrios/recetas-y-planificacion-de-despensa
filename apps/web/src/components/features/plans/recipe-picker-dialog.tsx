'use client';

import { normalizeName } from '@despensa/shared';
import { Search } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Button, Dialog, TextField, plural } from '@/components/ui';
import type { LibraryRecipe } from '@/data';
import { mealTypeName, type MealTypeNames } from './plan-text';

/** Rows drawn at once; typing narrows the list down. */
const VISIBLE_RECIPES = 40;

export interface RecipePickerDialogProps {
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
  /** «Comida del lunes 7 de diciembre». */
  slotName: string;
  /** Meal type of the slot: its recipes are listed first. */
  mealType: string;
  /** Every recipe the plan may use; the filters of the plan do not apply here. */
  recipes: readonly LibraryRecipe[];
  mealTypeNames: MealTypeNames;
  /** Recipe the slot has now, if any. */
  currentUid: string | null;
  /** Recipes already somewhere in the plan. */
  usedUids: ReadonlySet<string>;
  onPick: (recipe: LibraryRecipe) => void;
  /** Leaves the slot without a recipe. Offered only when it has one. */
  onClear: () => void;
}

/**
 * "Buscar una receta específica" (USER_FLOWS §5, step 3): a search by name
 * over the recipes the user can plan with, own and saved, whatever the
 * filters of the plan say. Also where a slot is left empty.
 */
export function RecipePickerDialog({
  isOpen,
  onOpenChange,
  slotName,
  mealType,
  recipes,
  mealTypeNames,
  currentUid,
  usedUids,
  onPick,
  onClear,
}: RecipePickerDialogProps) {
  const [query, setQuery] = useState('');

  const matches = useMemo(() => {
    const wanted = normalizeName(query);
    return recipes
      .filter((recipe) => wanted === '' || normalizeName(recipe.name).includes(wanted))
      .sort((a, b) => {
        const first = a.mealTypes.includes(mealType) ? 0 : 1;
        const second = b.mealTypes.includes(mealType) ? 0 : 1;
        return first - second || a.name.localeCompare(b.name, 'es-MX');
      });
  }, [recipes, query, mealType]);
  const visible = matches.slice(0, VISIBLE_RECIPES);

  const close = (open: boolean) => {
    if (!open) setQuery('');
    onOpenChange(open);
  };

  return (
    <Dialog
      isOpen={isOpen}
      onOpenChange={close}
      title="Elegir receta"
      actions={
        <>
          <Button variant="secondary" onPress={() => close(false)} className="w-full sm:w-auto">
            Cancelar
          </Button>
          {currentUid !== null ? (
            <Button
              variant="ghost"
              onPress={() => {
                onClear();
                close(false);
              }}
              className="w-full sm:w-auto"
            >
              Dejar vacío
            </Button>
          ) : null}
        </>
      }
    >
      <div className="flex flex-col gap-4 px-0.5 pb-1">
        <p className="text-sm text-fg-muted">Para {slotName}.</p>
        <TextField
          label="Buscar receta por nombre"
          type="search"
          isOptional
          autoComplete="off"
          enterKeyHint="search"
          icon={<Search size={20} />}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <p role="status" aria-live="polite" className="text-sm text-fg-muted tabular-nums">
          {matches.length === 0
            ? 'Ninguna receta coincide'
            : matches.length > visible.length
              ? `Mostrando ${visible.length} de ${plural(matches.length, 'receta', 'recetas')}. Escribe para acotar.`
              : plural(matches.length, 'receta', 'recetas')}
        </p>
        {visible.length > 0 ? (
          <ul aria-label="Recetas disponibles" className="flex flex-col">
            {visible.map((recipe) => {
              const notes = [
                recipe.mealTypes.map((key) => mealTypeName(mealTypeNames, key)).join(', '),
                recipe.uid === currentUid
                  ? 'Es la de este espacio'
                  : usedUids.has(recipe.uid)
                    ? 'Ya está en el plan'
                    : null,
              ].filter(Boolean);
              return (
                <li key={recipe.uid} className="border-b border-line last:border-b-0">
                  <button
                    type="button"
                    aria-current={recipe.uid === currentUid ? 'true' : undefined}
                    aria-describedby={`picker-notes-${recipe.uid}`}
                    onClick={() => {
                      onPick(recipe);
                      close(false);
                    }}
                    className="flex min-h-12 w-full cursor-pointer flex-col items-start justify-center rounded-sm px-2 py-2 text-left hover:bg-surface-sunken aria-[current=true]:bg-primary-soft"
                  >
                    <span className="text-base font-medium wrap-anywhere text-fg">
                      {recipe.name}
                    </span>
                  </button>
                  <p id={`picker-notes-${recipe.uid}`} className="px-2 pb-2 text-sm text-fg-muted">
                    {notes.join(' · ')}
                  </p>
                </li>
              );
            })}
          </ul>
        ) : null}
      </div>
    </Dialog>
  );
}
