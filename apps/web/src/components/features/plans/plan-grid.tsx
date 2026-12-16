'use client';

import {
  PLAN_LIMITS,
  addPlanSlot,
  canRemovePlanSlot,
  formatDayName,
  formatPlanRange,
  formatShortDay,
  hasSlotAlternative,
  listPlanDates,
  missingMealTypes,
  planSlotKey,
  replacePlanSlot,
  restorablePlanSlot,
  sortPlanMeals,
  type GeneratedMeal,
  type PlanGeneratorFilters,
  type PlanSlot,
} from '@despensa/shared';
import { ChevronDown, CircleAlert, CircleMinus, Plus, Search, Shuffle } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  Badge,
  Button,
  Dialog,
  IconButton,
  cx,
  plural,
  showToast,
  useAnnouncer,
  useMediaQuery,
} from '@/components/ui';
import { useRecipeImageSources, type LocalRecipe } from '@/data';
import { cardColorIndex } from '../recipes/recipe-card';
import {
  addMealLabel,
  addSlotLabel,
  capitalize,
  hasPlanFilters,
  mealTypeName,
  removeSlotLabel,
  slotLabel,
  slotNumber,
  slotTitle,
  type MealTypeNames,
} from './plan-text';
import { RecipePickerDialog } from './recipe-picker-dialog';

/** A slot as the grid receives it; `recipeName` is the copy kept by an accepted plan. */
export interface PlanGridMeal extends PlanSlot {
  recipeUid: string | null;
  recipeName?: string | null;
}

export interface PlanGridProps {
  startDate: string;
  endDate: string;
  /** Meal type keys of the plan, in its order: the columns of the table. */
  mealTypes: readonly string[];
  /** Every meal type of the catalog, in catalog order: what "Agregar comida" offers. */
  mealTypeNames: MealTypeNames;
  /**
   * The slots of the plan, each with what it holds. A day without an entry
   * for a meal type does not have that meal (it was removed, or never added);
   * an entry with `recipeUid: null` is a slot "Sin receta".
   */
  meals: readonly PlanGridMeal[];
  /** The recipes the user can plan with: own and saved ones still available. */
  recipes: readonly LocalRecipe[];
  /** Filters "generate another" respects. */
  filters: PlanGeneratorFilters;
  /** Today's local date, to mark the current day. */
  today: string;
  /** Puts a recipe (or none) in one slot. May reject: the grid tells the user. */
  onChange: (slot: PlanSlot, recipeUid: string | null) => void | Promise<void>;
  /** Adds a slot the plan did not have, with the recipe the grid chose (or none). */
  onAdd: (slot: PlanSlot, recipeUid: string | null) => void | Promise<void>;
  /** Takes a slot out of the plan. Never asked for the last one. */
  onRemove: (slot: PlanSlot) => void | Promise<void>;
}

const THUMBNAILS = [
  'bg-card-1',
  'bg-card-2',
  'bg-card-3',
  'bg-card-4',
  'bg-card-5',
  'bg-card-6',
] as const;

const slotKey = planSlotKey;

interface SlotView {
  slot: PlanSlot;
  /** «Complemento 2»: the meal type, numbered when the day has several of it. */
  title: string;
  /** Position among the slots of its day and meal type, from 1; null when it is the only one. */
  number: number | null;
  label: string;
  recipeUid: string | null;
  /** The recipe, when the user can still use it. */
  recipe: LocalRecipe | null;
  /** Name kept by the plan for a recipe that is gone. */
  savedName: string | null;
  canShuffle: boolean;
}

interface SlotProps {
  view: SlotView;
  imageUrl: string | null;
  compact: boolean;
  /** «Quitar postre del viernes 11 de diciembre». */
  removeLabel: string;
  canRemove: boolean;
  onSearch: () => void;
  onShuffle: () => void;
  onRemove: () => void;
}

function Thumbnail({ view, imageUrl }: { view: SlotView; imageUrl: string | null }) {
  const [failed, setFailed] = useState<string | null>(null);
  const base = 'flex size-12 shrink-0 items-center justify-center overflow-hidden rounded-sm';
  if (!view.recipe) {
    return view.recipeUid ? (
      <span aria-hidden="true" className={cx(base, 'bg-neutral-200 text-fg-muted')}>
        <CircleAlert size={20} />
      </span>
    ) : (
      <span aria-hidden="true" className={cx(base, 'border border-dashed border-control')} />
    );
  }
  if (imageUrl && failed !== imageUrl) {
    return (
      <span aria-hidden="true" className={cx(base, 'bg-neutral-800')}>
        <img
          src={imageUrl}
          alt=""
          loading="lazy"
          decoding="async"
          onError={() => setFailed(imageUrl)}
          className="size-full object-cover"
        />
      </span>
    );
  }
  return (
    <span
      aria-hidden="true"
      className={cx(
        base,
        THUMBNAILS[cardColorIndex(view.recipe.uid)],
        'font-display text-lg font-semibold text-white',
      )}
    >
      {view.recipe.name.trim().charAt(0).toLocaleUpperCase('es-MX')}
    </span>
  );
}

/** One slot: what it holds and its two actions (DESIGN_SYSTEM §6.3). */
function Slot({
  view,
  imageUrl,
  compact,
  removeLabel,
  canRemove,
  onSearch,
  onShuffle,
  onRemove,
}: SlotProps) {
  const { recipe, recipeUid, savedName, label } = view;
  const size = compact ? 'sm' : 'md';

  return (
    <div className={cx('flex min-w-0 gap-2', compact ? 'flex-col' : 'items-center')}>
      <div className="flex min-w-0 flex-1 items-center gap-3">
        <Thumbnail view={view} imageUrl={imageUrl} />
        <div className="min-w-0 flex-1">
          {recipe ? (
            <Link
              href={`/recetas/ver/?id=${recipe.uid}`}
              className={cx(
                'line-clamp-2 rounded-sm font-medium wrap-anywhere text-fg underline-offset-[3px] hover:underline',
                compact ? 'text-sm' : 'text-base',
              )}
            >
              {recipe.name}
            </Link>
          ) : recipeUid ? (
            <p className={cx('wrap-anywhere text-fg-muted', compact ? 'text-sm' : 'text-base')}>
              <span className="line-clamp-2 font-medium">{savedName ?? 'Receta'}</span>
              <span className="block text-sm">Ya no está disponible</span>
            </p>
          ) : (
            <p className={cx('text-fg-muted', compact ? 'text-sm' : 'text-base')}>Sin receta</p>
          )}
        </div>
      </div>
      {/* The same buttons whatever the slot holds, so focus stays put when it changes. */}
      <div className={cx('flex shrink-0', compact ? 'gap-2' : 'gap-1')}>
        <IconButton
          size={size}
          label={`Buscar receta para ${label}`}
          icon={<Search aria-hidden="true" size={20} />}
          data-slot-search={slotKey(view.slot)}
          onPress={onSearch}
        />
        <IconButton
          size={size}
          label={`Generar otra receta para ${label}`}
          icon={<Shuffle aria-hidden="true" size={20} />}
          isDisabled={!view.canShuffle}
          onPress={onShuffle}
        />
        <IconButton
          size={size}
          label={removeLabel}
          tone="destructive"
          icon={<CircleMinus aria-hidden="true" size={20} />}
          // The plan keeps at least one meal.
          isDisabled={!canRemove}
          onPress={onRemove}
        />
      </div>
    </div>
  );
}

/**
 * The meals of a plan, day by day (DESIGN_SYSTEM §6.3). From 768 px a real
 * table: days are rows, meal types are columns, each with its header; a day
 * without one of them shows an "Agregar" cell. Below that, one block per day
 * with its meals as a list; the page never scrolls sideways. Every slot has
 * "Buscar una receta", "Generar otra" and "Quitar", named after its day and
 * meal type; every day has "Agregar comida". Each change is announced, and
 * removing a slot can be undone from its notice.
 */
export function PlanGrid({
  startDate,
  endDate,
  mealTypes,
  mealTypeNames,
  meals,
  recipes,
  filters,
  today,
  onChange,
  onAdd,
  onRemove,
}: PlanGridProps) {
  const isWide = useMediaQuery('(min-width: 48rem)');
  const { announce, region } = useAnnouncer();
  const [picking, setPicking] = useState<PlanSlot | null>(null);
  const [isPickerOpen, setPickerOpen] = useState(false);
  const [addingTo, setAddingTo] = useState<string | null>(null);
  /** Element to focus once the grid has drawn a change: a CSS selector. */
  const [focusTarget, setFocusTarget] = useState<string | null>(null);

  const dates = useMemo(() => listPlanDates(startDate, endDate), [startDate, endDate]);
  const byUid = useMemo(() => new Map(recipes.map((recipe) => [recipe.uid, recipe])), [recipes]);
  const catalogOrder = useMemo(() => [...mealTypeNames.keys()], [mealTypeNames]);
  const columnOrder = useMemo(
    () => [...mealTypes, ...catalogOrder.filter((key) => !mealTypes.includes(key))],
    [mealTypes, catalogOrder],
  );

  /** The slots of the plan inside its dates, day by day and in the order of its meal types. */
  const normalized = useMemo<PlanGridMeal[]>(
    () =>
      sortPlanMeals(
        meals.filter((meal) => meal.date >= startDate && meal.date <= endDate),
        columnOrder,
      ),
    [meals, startDate, endDate, columnOrder],
  );
  const generated = useMemo<GeneratedMeal[]>(
    () =>
      normalized.map(({ date, mealType, seq, recipeUid }) => ({
        date,
        mealType,
        seq: seq ?? 0,
        recipeUid,
      })),
    [normalized],
  );
  /** The latest slots, for "Deshacer", which may run after other changes. */
  const latest = useRef(generated);
  useEffect(() => {
    latest.current = generated;
  }, [generated]);

  const views = useMemo(
    () =>
      new Map(
        normalized.map((meal): [string, SlotView] => {
          const slot = { date: meal.date, mealType: meal.mealType, seq: meal.seq ?? 0 };
          const number = slotNumber(normalized, slot);
          return [
            slotKey(slot),
            {
              slot,
              title: slotTitle(slot, mealTypeNames, number),
              number,
              label: slotLabel(slot, mealTypeNames, number),
              recipeUid: meal.recipeUid,
              recipe: meal.recipeUid ? (byUid.get(meal.recipeUid) ?? null) : null,
              savedName: meal.recipeName ?? null,
              canShuffle: hasSlotAlternative({
                meals: generated,
                slot,
                candidates: recipes,
                filters,
              }),
            },
          ];
        }),
      ),
    [normalized, generated, byUid, recipes, filters, mealTypeNames],
  );

  const planned = useMemo(
    () =>
      [...new Set(normalized.flatMap((meal) => meal.recipeUid ?? []))].flatMap(
        (uid) => byUid.get(uid) ?? [],
      ),
    [normalized, byUid],
  );
  const images = useRecipeImageSources(planned);
  const usedUids = useMemo(() => new Set(planned.map((recipe) => recipe.uid)), [planned]);

  useEffect(() => {
    if (!focusTarget) return;
    document.querySelector<HTMLElement>(focusTarget)?.focus();
    setFocusTarget(null);
  }, [focusTarget, normalized]);

  const apply = async (slot: PlanSlot, recipeUid: string | null, message: string) => {
    try {
      await onChange(slot, recipeUid);
      announce(message);
    } catch {
      showToast({
        variant: 'error',
        message: 'No pudimos cambiar esa receta. Inténtalo de nuevo en un momento.',
      });
    }
  };

  const shuffle = (view: SlotView) => {
    const { slot, label } = view;
    const result = replacePlanSlot({
      meals: generated,
      slot,
      candidates: recipes,
      filters,
    });
    if (!result.changed || result.recipeUid === null) {
      announce(`${label}: no hay otra receta para este espacio`);
      return;
    }
    const name = byUid.get(result.recipeUid)?.name ?? '';
    void apply(
      slot,
      result.recipeUid,
      result.repeated
        ? `${label}: ahora es ${name}. Ya no quedan recetas sin usar, así que se repite en el plan.`
        : `${label}: ahora es ${name}`,
    );
  };

  /**
   * "Agregar comida": the new slot gets a recipe the way "Generar otra" picks
   * one. A repeatable meal type the day already has ("Complemento") gets one
   * more slot, after the ones it has.
   */
  const add = async (request: PlanSlot) => {
    const result = addPlanSlot({
      meals: generated,
      slot: request,
      mealTypeOrder: columnOrder,
      candidates: recipes,
      filters,
    });
    const slot = result.slot;
    if (!result.added || !slot) return;
    const label = slotLabel(slot, mealTypeNames, slotNumber(result.meals, slot));
    try {
      await onAdd(slot, result.recipeUid);
    } catch {
      showToast({
        variant: 'error',
        message: 'No pudimos agregar esa comida. Inténtalo de nuevo en un momento.',
      });
      return;
    }
    const name = result.recipeUid ? (byUid.get(result.recipeUid)?.name ?? '') : null;
    announce(
      name === null
        ? `Se agregó ${label}, sin receta: no hay recetas de ese tipo${hasPlanFilters(filters) ? ' que cumplan los filtros' : ''}`
        : result.repeated
          ? `Se agregó ${label} con ${name}. Ya no quedan recetas sin usar, así que se repite en el plan.`
          : `Se agregó ${label} con ${name}`,
    );
    setFocusTarget(`[data-slot-search="${slotKey(slot)}"]`);
  };

  /** "Quitar", with "Deshacer" in its notice instead of a confirmation. */
  const remove = async (view: SlotView) => {
    const { slot, recipeUid } = view;
    try {
      await onRemove(slot);
    } catch {
      showToast({
        variant: 'error',
        message: 'No pudimos quitar esa comida. Inténtalo de nuevo en un momento.',
      });
      return;
    }
    setFocusTarget(`[data-add-meal="${slot.date}"]`);
    const removedText = removeSlotLabel(slot, mealTypeNames, view.number).replace(/^Quitar /, '');
    showToast({
      variant: 'info',
      message: `Se quitó ${removedText}`,
      action: {
        label: 'Deshacer',
        onAction: () => {
          // Back to the same slot; a "Complemento" whose seq was taken meanwhile
          // comes back after the others of its day.
          const target = restorablePlanSlot(latest.current, slot);
          if (!target) {
            showToast({
              variant: 'error',
              message: `No pudimos volver a agregar esa comida: ese día ya tiene ${PLAN_LIMITS.maxRepeatsPerDay} de ese tipo. Quita uno primero.`,
            });
            return;
          }
          void Promise.resolve(onAdd(target, recipeUid))
            .then(() => announce(`Se volvió a agregar ${view.label}`))
            .catch(() =>
              showToast({
                variant: 'error',
                message: 'No pudimos volver a agregar esa comida. Inténtalo de nuevo.',
              }),
            );
        },
      },
    });
  };

  const canRemove = normalized.length > 1;
  /** The slots of that day and meal type, by seq; empty when the day does not have it. */
  const slotsOf = (date: string, mealType: string): SlotView[] =>
    normalized.flatMap((meal) =>
      meal.date === date && meal.mealType === mealType
        ? (views.get(slotKey({ date, mealType, seq: meal.seq ?? 0 })) ?? [])
        : [],
    );
  const missingOn = (date: string) => missingMealTypes(normalized, date, catalogOrder);
  const renderSlot = (view: SlotView, compact: boolean) => (
    <Slot
      view={view}
      compact={compact}
      imageUrl={view.recipe ? (images.get(view.recipe.uid) ?? null) : null}
      removeLabel={removeSlotLabel(view.slot, mealTypeNames, view.number)}
      canRemove={canRemove && canRemovePlanSlot(normalized, view.slot)}
      onSearch={() => {
        setPicking(view.slot);
        setPickerOpen(true);
      }}
      onShuffle={() => shuffle(view)}
      onRemove={() => void remove(view)}
    />
  );
  const renderAddMeal = (date: string, compact: boolean) =>
    missingOn(date).length > 0 ? (
      <Button
        variant={compact ? 'link' : 'ghost'}
        size="sm"
        icon={compact ? undefined : <Plus aria-hidden="true" size={16} />}
        aria-label={addMealLabel(date)}
        data-add-meal={date}
        onPress={() => setAddingTo(date)}
        className={compact ? 'mt-2 text-left text-sm whitespace-normal' : 'self-start'}
      >
        Agregar comida
      </Button>
    ) : null;

  const pickingView = picking ? views.get(slotKey(picking)) : undefined;
  const addingOptions = addingTo ? missingOn(addingTo) : [];

  return (
    <div>
      {region}
      {isWide ? (
        <div
          role="region"
          aria-label="Tabla del plan, desplazable"
          tabIndex={0}
          className="overflow-x-auto rounded-lg border border-line bg-surface"
        >
          <table className="w-full border-collapse text-left">
            <caption className="sr-only">Plan {formatPlanRange(startDate, endDate)}</caption>
            <thead>
              <tr>
                <th scope="col" className="w-28 border-b border-line bg-canvas p-3">
                  <span className="sr-only">Día</span>
                </th>
                {mealTypes.map((key) => (
                  <th
                    key={key}
                    scope="col"
                    className="min-w-42 border-b border-l border-line bg-canvas p-3 text-sm font-semibold text-fg"
                  >
                    {mealTypeName(mealTypeNames, key)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {dates.map((date) => (
                <tr key={date} className="border-b border-line last:border-b-0">
                  <th
                    scope="row"
                    className={cx(
                      'sticky left-0 w-28 p-3 align-top text-sm font-semibold text-fg',
                      date === today ? 'bg-primary-soft' : 'bg-canvas',
                    )}
                  >
                    <span aria-hidden="true">{formatShortDay(date)}</span>
                    <span className="sr-only">{formatDayName(date)}</span>
                    {date === today ? (
                      <Badge tone="solid" className="mt-1">
                        Hoy
                      </Badge>
                    ) : null}
                    <span className="block font-normal">{renderAddMeal(date, true)}</span>
                  </th>
                  {mealTypes.map((key) => {
                    const cell = slotsOf(date, key);
                    return (
                      <td key={key} className="min-w-42 border-l border-line p-3 align-top">
                        {cell.length === 1 ? (
                          renderSlot(cell[0] as SlotView, true)
                        ) : cell.length > 1 ? (
                          // Several slots of one meal type ("Complemento"): numbered, one under another.
                          <ul className="flex flex-col gap-3">
                            {cell.map((view) => (
                              <li
                                key={slotKey(view.slot)}
                                className="flex flex-col gap-1 border-b border-line pb-3 last:border-b-0 last:pb-0"
                              >
                                <p className="text-xs font-semibold text-fg-muted">{view.title}</p>
                                {renderSlot(view, true)}
                              </li>
                            ))}
                          </ul>
                        ) : (
                          // The day does not have this meal: a dashed cell to add it.
                          <div className="flex min-h-12 items-center rounded-sm border border-dashed border-control px-2">
                            <Button
                              variant="ghost"
                              size="sm"
                              icon={<Plus aria-hidden="true" size={16} />}
                              aria-label={addSlotLabel({ date, mealType: key }, mealTypeNames)}
                              data-add-slot={slotKey({ date, mealType: key })}
                              onPress={() => void add({ date, mealType: key })}
                            >
                              Agregar
                            </Button>
                          </div>
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <Agenda
          dates={dates}
          mealTypes={mealTypes}
          today={today}
          slotsOf={slotsOf}
          renderSlot={(view) => renderSlot(view, false)}
          renderAddMeal={(date) => renderAddMeal(date, false)}
        />
      )}

      <RecipePickerDialog
        isOpen={isPickerOpen && pickingView !== undefined}
        onOpenChange={setPickerOpen}
        slotName={pickingView?.label ?? ''}
        mealType={picking?.mealType ?? ''}
        recipes={recipes}
        mealTypeNames={mealTypeNames}
        currentUid={pickingView?.recipeUid ?? null}
        usedUids={usedUids}
        onPick={(recipe) => {
          if (!pickingView || recipe.uid === pickingView.recipeUid) return;
          void apply(pickingView.slot, recipe.uid, `${pickingView.label}: ahora es ${recipe.name}`);
        }}
        onClear={() => {
          if (pickingView) void apply(pickingView.slot, null, `${pickingView.label}: quedó vacío`);
        }}
      />

      <Dialog
        isOpen={addingTo !== null && addingOptions.length > 0}
        onOpenChange={(open) => {
          if (!open) setAddingTo(null);
        }}
        title={addingTo ? addMealLabel(addingTo) : ''}
      >
        <p className="text-sm text-fg-muted">
          Elige el tipo de comida. Le pondremos una receta al azar que cumpla los filtros del plan;
          después puedes cambiarla.
        </p>
        <ul aria-label="Tipos de comida" className="mt-3 flex flex-col gap-2">
          {addingOptions.map((key) => (
            <li key={key}>
              <Button
                variant="secondary"
                fullWidth
                onPress={() => {
                  const date = addingTo;
                  setAddingTo(null);
                  if (date) void add({ date, mealType: key });
                }}
              >
                {mealTypeName(mealTypeNames, key)}
              </Button>
            </li>
          ))}
        </ul>
      </Dialog>
    </div>
  );
}

interface AgendaProps {
  dates: readonly string[];
  mealTypes: readonly string[];
  today: string;
  /** Empty when the day does not have that meal; several for a repeated "Complemento". */
  slotsOf: (date: string, mealType: string) => SlotView[];
  renderSlot: (view: SlotView) => ReactNode;
  renderAddMeal: (date: string) => ReactNode;
}

/** Plans longer than this start with one day open (DESIGN_SYSTEM §6.3). */
const ALL_OPEN_UP_TO = 7;

/** Narrow screens: one block per day, its meals as a list. */
function Agenda({ dates, mealTypes, today, slotsOf, renderSlot, renderAddMeal }: AgendaProps) {
  const collapsible = dates.length > ALL_OPEN_UP_TO;
  const [open, setOpen] = useState<ReadonlySet<string>>(() => {
    if (!collapsible) return new Set(dates);
    const first = dates.includes(today) ? today : dates[0];
    return new Set(first ? [first] : []);
  });
  // Days added by a change of range are shown open while everything fits.
  const isOpen = (date: string) => !collapsible || open.has(date);

  const toggle = (date: string) => {
    setOpen((current) => {
      const next = new Set(current);
      if (next.has(date)) next.delete(date);
      else next.add(date);
      return next;
    });
  };

  return (
    <div className="flex flex-col gap-3">
      {collapsible ? (
        <div className="flex flex-wrap gap-x-4 gap-y-1">
          <Button variant="link" className="text-sm" onPress={() => setOpen(new Set(dates))}>
            Abrir todos los días
          </Button>
          <Button variant="link" className="text-sm" onPress={() => setOpen(new Set())}>
            Cerrar todos los días
          </Button>
        </div>
      ) : null}
      {dates.map((date) => {
        const expanded = isOpen(date);
        const dayViews = mealTypes.flatMap((key) => slotsOf(date, key));
        const filled = dayViews.filter((view) => view.recipeUid !== null).length;
        const heading = capitalize(formatDayName(date));
        const panelId = `plan-day-${date}`;
        return (
          <section
            key={date}
            aria-label={heading}
            className={cx(
              'rounded-lg border border-line bg-surface',
              date === today && 'border-l-4 border-l-primary',
            )}
          >
            <h3 className="font-display text-lg text-fg">
              {collapsible ? (
                <button
                  type="button"
                  aria-expanded={expanded}
                  aria-controls={panelId}
                  onClick={() => toggle(date)}
                  className="flex min-h-12 w-full cursor-pointer items-center justify-between gap-3 rounded-lg px-4 py-2 text-left"
                >
                  <span>
                    {heading}
                    {date === today ? <span className="sr-only">, hoy</span> : null}
                  </span>
                  <span className="flex shrink-0 items-center gap-2 font-sans text-sm font-normal text-fg-muted">
                    {filled} de {plural(dayViews.length, 'comida', 'comidas')}
                    <ChevronDown
                      aria-hidden="true"
                      size={20}
                      className={cx(
                        'transition-transform duration-(--duration-fast) motion-reduce:transition-none',
                        expanded && 'rotate-180',
                      )}
                    />
                  </span>
                </button>
              ) : (
                <span className="flex min-h-12 items-center justify-between gap-3 px-4 py-2">
                  <span>{heading}</span>
                  {date === today ? <Badge tone="solid">Hoy</Badge> : null}
                </span>
              )}
            </h3>
            <div id={panelId} hidden={!expanded} className="border-t border-line">
              {dayViews.length > 0 ? (
                <ul>
                  {dayViews.map((view) => (
                    <li
                      key={slotKey(view.slot)}
                      className="border-b border-line px-4 py-3 last:border-b-0"
                    >
                      <div role="group" aria-label={view.label} className="flex flex-col gap-1.5">
                        <p className="text-xs font-semibold tracking-wide text-fg-muted uppercase">
                          {view.title}
                        </p>
                        {renderSlot(view)}
                      </div>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="px-4 pt-3 text-base text-fg-muted">Sin comidas este día.</p>
              )}
              <div className="border-t border-line px-4 py-2 empty:hidden">
                {renderAddMeal(date)}
              </div>
            </div>
          </section>
        );
      })}
    </div>
  );
}
