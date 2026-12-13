'use client';

import { RECIPE_LIMITS } from '@despensa/shared';
import { Plus, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import {
  Button,
  ComboBox,
  IconButton,
  QuantityField,
  quantityError,
  showToast,
  useAnnouncer,
  type ComboBoxOption,
} from '@/components/ui';
import { FIELD_IDS, emptyRow, type IngredientRowValues, type RowField } from './recipe-form-model';

export interface IngredientRowsProps {
  rows: readonly IngredientRowValues[];
  onChange: (rows: IngredientRowValues[]) => void;
  createId: () => string;
  ingredientOptions: readonly ComboBoxOption[] | undefined;
  unitOptions: readonly ComboBoxOption[] | undefined;
  storeOptions: readonly ComboBoxOption[] | undefined;
  /** Errors after a failed submit, by position. */
  errors: ReadonlyArray<Partial<Record<RowField, string>>>;
  /** Error of the list as a whole. */
  errorMessage?: string;
  isDisabled?: boolean;
}

const NO_OPTIONS: readonly ComboBoxOption[] = [];

/**
 * Ingredient lines of a recipe (USER_FLOWS §4): quantity, unit, ingredient
 * and, optionally, where to buy it. On phones each line takes three rows; from
 * 768 px two: the form is 720 px wide at most, too narrow for the single row
 * of DESIGN_SYSTEM §5.6 without squeezing the ingredient name.
 */
export function IngredientRows({
  rows,
  onChange,
  createId,
  ingredientOptions,
  unitOptions,
  storeOptions,
  errors,
  errorMessage,
  isDisabled = false,
}: IngredientRowsProps) {
  const { announce, region } = useAnnouncer();
  const container = useRef<HTMLDivElement | null>(null);
  const [focusRequest, setFocusRequest] = useState<string | null>(null);
  /** Quantities the user already left: their format is checked from then on. */
  const [checked, setChecked] = useState<ReadonlySet<string>>(() => new Set());

  useEffect(() => {
    if (!focusRequest) return;
    document.getElementById(focusRequest)?.focus();
    setFocusRequest(null);
  }, [focusRequest]);

  const update = (id: string, patch: Partial<IngredientRowValues>) =>
    onChange(rows.map((row) => (row.id === id ? { ...row, ...patch } : row)));

  const add = () => {
    onChange([...rows, emptyRow(createId())]);
    setFocusRequest(FIELD_IDS.row(rows.length, 'quantity'));
    announce(`Ingrediente ${rows.length + 1} agregado`);
  };

  const remove = (index: number) => {
    const row = rows[index];
    if (!row) return;
    const next = rows.filter((item) => item.id !== row.id);
    onChange(next);
    const neighbor = Math.min(index, next.length - 1);
    setFocusRequest(FIELD_IDS.row(neighbor, 'quantity'));
    announce(`Ingrediente ${index + 1} quitado`);
    showToast({
      variant: 'info',
      message: 'Ingrediente quitado',
      action: {
        label: 'Deshacer',
        onAction: () => {
          const restored = next.slice();
          restored.splice(Math.min(index, restored.length), 0, row);
          onChange(restored);
        },
      },
    });
  };

  const canAdd = rows.length < RECIPE_LIMITS.ingredientsMax;

  return (
    <div ref={container} className="flex flex-col gap-3">
      <ol className="flex flex-col gap-3">
        {rows.map((row, index) => {
          const number = index + 1;
          const rowErrors = errors[index] ?? {};
          const quantityMessage =
            rowErrors.quantity ??
            (checked.has(row.id) && row.quantity.trim() !== ''
              ? (quantityError(row.quantity) ?? undefined)
              : undefined);
          return (
            <li
              key={row.id}
              className="rounded-lg border border-line bg-surface p-3 focus-within:border-control-hover"
            >
              {/* The group is inside the item: a list may only contain list items. */}
              <div role="group" aria-label={`Ingrediente ${number}`}>
                <p aria-hidden="true" className="mb-2 text-sm font-medium text-fg-muted md:hidden">
                  Ingrediente {number}
                </p>
                <div className="grid grid-cols-[104px_minmax(0,1fr)] gap-3 md:grid-cols-[104px_160px_minmax(0,1fr)]">
                  <QuantityField
                    id={FIELD_IDS.row(index, 'quantity')}
                    value={row.quantity}
                    isDisabled={isDisabled}
                    errorMessage={quantityMessage}
                    onChange={(quantity) => update(row.id, { quantity })}
                    onBlur={() => setChecked((previous) => new Set(previous).add(row.id))}
                  />
                  <ComboBox
                    id={FIELD_IDS.row(index, 'unit')}
                    label="Unidad"
                    options={unitOptions ?? NO_OPTIONS}
                    isLoading={unitOptions === undefined}
                    value={row.unit}
                    isDisabled={isDisabled}
                    maxLength={RECIPE_LIMITS.unitNameMax}
                    errorMessage={rowErrors.unit}
                    newValueHint="Se guardará en tu catálogo"
                    onChange={(unit) => update(row.id, { unit })}
                  />
                  <ComboBox
                    id={FIELD_IDS.row(index, 'ingredient')}
                    label="Ingrediente"
                    options={ingredientOptions ?? NO_OPTIONS}
                    isLoading={ingredientOptions === undefined}
                    value={row.ingredient}
                    isDisabled={isDisabled}
                    maxLength={RECIPE_LIMITS.ingredientNameMax}
                    errorMessage={rowErrors.ingredient}
                    newValueHint="Se guardará en tu catálogo"
                    onChange={(ingredient) => update(row.id, { ingredient })}
                    className="col-span-2 md:col-span-1"
                  />
                  <div className="col-span-2 flex items-start gap-1 md:col-span-3">
                    <ComboBox
                      id={FIELD_IDS.row(index, 'store')}
                      label="Dónde comprar"
                      isOptional
                      options={storeOptions ?? NO_OPTIONS}
                      isLoading={storeOptions === undefined}
                      value={row.store}
                      isDisabled={isDisabled}
                      maxLength={60}
                      errorMessage={rowErrors.store}
                      newValueHint="Se guardará en tus tiendas"
                      onChange={(store) => update(row.id, { store })}
                      className="min-w-0 flex-1"
                    />
                    <IconButton
                      label={`Quitar ingrediente ${number}`}
                      icon={<Trash2 aria-hidden="true" size={20} />}
                      tone="destructive"
                      isDisabled={isDisabled || rows.length <= 1}
                      onPress={() => remove(index)}
                      // Lines up with the inputs, below their labels.
                      className="mt-[1.6875rem]"
                    />
                  </div>
                </div>
              </div>
            </li>
          );
        })}
      </ol>
      {errorMessage ? (
        <p id={`${FIELD_IDS.ingredients}-error`} className="text-sm text-danger-fg">
          {errorMessage}
        </p>
      ) : null}
      {canAdd ? (
        <Button
          variant="secondary"
          fullWidth
          icon={<Plus aria-hidden="true" size={20} />}
          isDisabled={isDisabled}
          onPress={add}
        >
          Agregar ingrediente
        </Button>
      ) : (
        <p className="text-sm text-fg-muted">
          Una receta admite máximo {RECIPE_LIMITS.ingredientsMax} ingredientes.
        </p>
      )}
      {region}
    </div>
  );
}
