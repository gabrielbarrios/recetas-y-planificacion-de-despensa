'use client';

import {
  COST_LABELS,
  DIFFICULTY_LABELS,
  EMPTY_RECIPE_FILTERS,
  RECIPE_COSTS,
  RECIPE_DIFFICULTIES,
  RECIPE_LIMITS,
  countActiveFilters,
  formatDuration,
  type RecipeCost,
  type RecipeDifficulty,
  type RecipeFilters,
} from '@despensa/shared';
import { Search, SlidersHorizontal, X } from 'lucide-react';
import { useState } from 'react';
import {
  Button,
  ChipGroup,
  Dialog,
  NumberField,
  TextField,
  type ChipOption,
} from '@/components/ui';

export interface RecipeFiltersPanelProps {
  filters: RecipeFilters;
  onChange: (filters: RecipeFilters) => void;
  mealTypes: ReadonlyArray<{ key: string; name: string }>;
  /** Enter in the name field. Buscar sends the search at once; Recetas has nothing to wait for. */
  onSubmit?: () => void;
}

const DIFFICULTY_OPTIONS: ChipOption[] = RECIPE_DIFFICULTIES.map((value) => ({
  value,
  label: DIFFICULTY_LABELS[value],
}));
const COST_OPTIONS: ChipOption[] = RECIPE_COSTS.map((value) => ({
  value,
  label: `${COST_LABELS[value].symbol} ${COST_LABELS[value].name}`,
}));

function rangeText(min: number | null, max: number | null, format: (value: number) => string) {
  if (min !== null && max !== null) {
    return min === max ? format(min) : `de ${format(min)} a ${format(max)}`;
  }
  if (min !== null) return `desde ${format(min)}`;
  return max !== null ? `hasta ${format(max)}` : '';
}

interface ActiveFilter {
  key: string;
  label: string;
  clear: () => RecipeFilters;
}

/** The filters in use, one removable chip each. */
function activeFilters(
  filters: RecipeFilters,
  mealTypes: RecipeFiltersPanelProps['mealTypes'],
): ActiveFilter[] {
  const active: ActiveFilter[] = [];
  const name = filters.name.trim();
  if (name !== '') {
    active.push({
      key: 'name',
      label: `Nombre: «${name}»`,
      clear: () => ({ ...filters, name: '' }),
    });
  }
  for (const key of filters.mealTypes) {
    active.push({
      key: `meal-${key}`,
      label: mealTypes.find((item) => item.key === key)?.name ?? key,
      clear: () => ({ ...filters, mealTypes: filters.mealTypes.filter((item) => item !== key) }),
    });
  }
  if (filters.servingsMin !== null || filters.servingsMax !== null) {
    active.push({
      key: 'servings',
      label: `Raciones: ${rangeText(filters.servingsMin, filters.servingsMax, String)}`,
      clear: () => ({ ...filters, servingsMin: null, servingsMax: null }),
    });
  }
  if (filters.durationMin !== null || filters.durationMax !== null) {
    active.push({
      key: 'duration',
      label: `Duración: ${rangeText(filters.durationMin, filters.durationMax, formatDuration)}`,
      clear: () => ({ ...filters, durationMin: null, durationMax: null }),
    });
  }
  for (const value of filters.difficulties) {
    active.push({
      key: `difficulty-${value}`,
      label: `Dificultad: ${DIFFICULTY_LABELS[value].toLocaleLowerCase('es-MX')}`,
      clear: () => ({
        ...filters,
        difficulties: filters.difficulties.filter((item) => item !== value),
      }),
    });
  }
  for (const value of filters.costs) {
    active.push({
      key: `cost-${value}`,
      label: `Costo: ${COST_LABELS[value].name.toLocaleLowerCase('es-MX')}`,
      clear: () => ({ ...filters, costs: filters.costs.filter((item) => item !== value) }),
    });
  }
  return active;
}

/**
 * DESIGN_SYSTEM §6.6: name search always visible, the other five filters in a
 * dialog (bottom sheet on phones). The panel only reports changes: Recetas
 * applies them at once on local data, Buscar turns them into a request.
 */
export function RecipeFiltersPanel({
  filters,
  onChange,
  mealTypes,
  onSubmit,
}: RecipeFiltersPanelProps) {
  const [isOpen, setOpen] = useState(false);
  const count = countActiveFilters({ ...filters, name: '' });
  const active = activeFilters(filters, mealTypes);

  return (
    <div className="flex flex-col gap-3">
      <form
        role="search"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit?.();
        }}
        className="flex flex-col gap-3 sm:flex-row sm:items-end"
      >
        <TextField
          label="Buscar por nombre"
          type="search"
          isOptional
          autoComplete="off"
          enterKeyHint="search"
          icon={<Search size={20} />}
          value={filters.name}
          onChange={(event) => onChange({ ...filters, name: event.target.value })}
          className="sm:w-80"
        />
        <Button
          variant="secondary"
          size="lg"
          icon={<SlidersHorizontal aria-hidden="true" size={20} />}
          onPress={() => setOpen(true)}
          className="min-h-12"
        >
          {count > 0 ? `Filtros · ${count}` : 'Filtros'}
        </Button>
      </form>

      {active.length > 0 ? (
        <div className="flex flex-wrap items-center gap-2">
          <ul aria-label="Filtros activos" className="flex flex-wrap gap-2">
            {active.map((item) => (
              <li key={item.key}>
                <button
                  type="button"
                  aria-label={`Quitar filtro: ${item.label}`}
                  onClick={() => onChange(item.clear())}
                  className="inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-full border-2 border-primary bg-primary-soft pr-2 pl-3 text-sm font-semibold text-primary-active hover:bg-primary-soft-strong active:scale-[0.97]"
                >
                  <span>{item.label}</span>
                  <X aria-hidden="true" size={16} />
                </button>
              </li>
            ))}
          </ul>
          <Button variant="link" className="text-sm" onPress={() => onChange(EMPTY_RECIPE_FILTERS)}>
            Limpiar filtros
          </Button>
        </div>
      ) : null}

      <Dialog
        isOpen={isOpen}
        onOpenChange={setOpen}
        title="Filtros"
        actions={
          <>
            <Button onPress={() => setOpen(false)} className="w-full sm:w-auto">
              Ver recetas
            </Button>
            <Button
              variant="ghost"
              onPress={() => onChange({ ...EMPTY_RECIPE_FILTERS, name: filters.name })}
              className="w-full sm:w-auto"
            >
              Quitar filtros
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-6 px-0.5 pb-1">
          <ChipGroup
            label="Tipo de comida"
            options={mealTypes.map((item) => ({ value: item.key, label: item.name }))}
            value={filters.mealTypes}
            onChange={(next) => onChange({ ...filters, mealTypes: next })}
          />
          <fieldset className="flex min-w-0 flex-col gap-2">
            <legend className="mb-2 text-sm font-medium text-fg">Raciones</legend>
            <div className="grid grid-cols-2 gap-3">
              <NumberField
                label="Desde"
                isOptional
                hideStepper
                minValue={RECIPE_LIMITS.servingsMin}
                maxValue={RECIPE_LIMITS.servingsMax}
                value={filters.servingsMin}
                onChange={(servingsMin) => onChange({ ...filters, servingsMin })}
              />
              <NumberField
                label="Hasta"
                isOptional
                hideStepper
                minValue={RECIPE_LIMITS.servingsMin}
                maxValue={RECIPE_LIMITS.servingsMax}
                value={filters.servingsMax}
                onChange={(servingsMax) => onChange({ ...filters, servingsMax })}
              />
            </div>
          </fieldset>
          <fieldset className="flex min-w-0 flex-col gap-2">
            <legend className="mb-2 text-sm font-medium text-fg">Duración en minutos</legend>
            <div className="grid grid-cols-2 gap-3">
              <NumberField
                label="Desde"
                isOptional
                hideStepper
                minValue={RECIPE_LIMITS.durationMin}
                maxValue={RECIPE_LIMITS.durationMax}
                value={filters.durationMin}
                onChange={(durationMin) => onChange({ ...filters, durationMin })}
              />
              <NumberField
                label="Hasta"
                isOptional
                hideStepper
                minValue={RECIPE_LIMITS.durationMin}
                maxValue={RECIPE_LIMITS.durationMax}
                value={filters.durationMax}
                onChange={(durationMax) => onChange({ ...filters, durationMax })}
              />
            </div>
          </fieldset>
          <ChipGroup
            label="Dificultad"
            options={DIFFICULTY_OPTIONS}
            value={filters.difficulties}
            onChange={(next) => onChange({ ...filters, difficulties: next as RecipeDifficulty[] })}
          />
          <ChipGroup
            label="Costo"
            options={COST_OPTIONS}
            value={filters.costs}
            onChange={(next) => onChange({ ...filters, costs: next as RecipeCost[] })}
          />
        </div>
      </Dialog>
    </div>
  );
}
