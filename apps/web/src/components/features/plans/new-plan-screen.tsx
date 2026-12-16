'use client';

import {
  COST_LABELS,
  DIFFICULTY_LABELS,
  PLAN_LIMITS,
  RECIPE_COSTS,
  RECIPE_DIFFICULTIES,
  RECIPE_LIMITS,
  addDays,
  daysInRange,
  formatLongDate,
  formatPlanLength,
  formatPlanRange,
  generatePlan,
  isPlanDate,
  listPlanDates,
  localDateKey,
  mealTypesWithoutCandidates,
  planEndDate,
  planMealTypesOf,
  planSlotKey,
  proposePlanName,
  sortPlanMeals,
  type GeneratePlanResult,
  type PlanType,
  type RecipeCost,
  type RecipeDifficulty,
} from '@despensa/shared';
import type { PlanInput } from '@despensa/types';
import { CookingPot, Plus, Shuffle } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState, type FormEvent, type Ref } from 'react';
import {
  Alert,
  Button,
  ButtonLink,
  ChipGroup,
  ConfirmDialog,
  DateField,
  EmptyState,
  FormErrorSummary,
  NumberField,
  SegmentedControl,
  Skeleton,
  SkeletonGroup,
  SkeletonText,
  TextField,
  plural,
  showToast,
  useAnnouncer,
  type ChipOption,
  type SegmentOption,
  type SummaryItem,
} from '@/components/ui';
import {
  PlanRecipesUnavailableError,
  useMealTypes,
  useNetwork,
  usePlanDraft,
  usePlanRecipes,
  useWorkspace,
  type LocalRecipe,
  type LocalMealType,
  type PlanDraft,
  type PlanDraftConfig,
  type PlanDraftMeal,
} from '@/data';
import { pantryReviewHref } from '../shopping/shopping-text';
import { PageHeader } from '../shell/page-header';
import { PlanGrid } from './plan-grid';
import { hasPlanFilters, listText, mealTypeName } from './plan-text';

const BACK = { href: '/despensa/', label: 'Despensa' };

const TYPE_OPTIONS: ReadonlyArray<SegmentOption<PlanType>> = [
  { value: 'day', label: 'Un día' },
  { value: 'week', label: 'Una semana' },
  { value: 'custom', label: 'Rango personalizado' },
];
const DIFFICULTY_OPTIONS: ChipOption[] = RECIPE_DIFFICULTIES.map((value) => ({
  value,
  label: DIFFICULTY_LABELS[value],
}));
const COST_OPTIONS: ChipOption[] = RECIPE_COSTS.map((value) => ({
  value,
  label: `${COST_LABELS[value].symbol} ${COST_LABELS[value].name}`,
}));

const FIELD_IDS = {
  startDate: 'plan-start',
  endDate: 'plan-end',
  mealTypes: 'plan-meal-types',
  durationMax: 'plan-duration-max',
  name: 'plan-name',
} as const;
type FieldName = keyof typeof FIELD_IDS;
type FieldErrors = Partial<Record<FieldName, string>>;

type Phase = 'configure' | 'shortage' | 'review';

function defaultConfig(today: string): PlanDraftConfig {
  const endDate = planEndDate('week', today);
  return {
    name: proposePlanName('week', today, endDate),
    nameEdited: false,
    planType: 'week',
    startDate: today,
    endDate,
    mealTypes: [],
    filters: { durationMin: null, durationMax: null, difficulties: [], costs: [] },
  };
}

/** Applies a change to the configuration keeping the end date and the proposed name coherent. */
function withChange(config: PlanDraftConfig, patch: Partial<PlanDraftConfig>): PlanDraftConfig {
  const next = { ...config, ...patch };
  if (isPlanDate(next.startDate)) {
    if (next.planType !== 'custom') {
      next.endDate = planEndDate(next.planType, next.startDate);
    } else if (!isPlanDate(next.endDate) || next.endDate < next.startDate) {
      // Only when the start moved past the end; an end typed by the user is validated, not fixed.
      if (patch.endDate === undefined) next.endDate = next.startDate;
    }
  }
  if (!next.nameEdited && isPlanDate(next.startDate) && isPlanDate(next.endDate)) {
    next.name = proposePlanName(next.planType, next.startDate, next.endDate);
  }
  return next;
}

function validate(config: PlanDraftConfig): FieldErrors {
  const errors: FieldErrors = {};
  if (!isPlanDate(config.startDate)) {
    errors.startDate = 'Elige una fecha de inicio.';
  } else if (config.planType === 'custom') {
    if (!isPlanDate(config.endDate)) {
      errors.endDate = 'Elige una fecha final.';
    } else {
      const days = daysInRange(config.startDate, config.endDate);
      if (days < 1) errors.endDate = 'La fecha final no puede ser anterior a la inicial.';
      else if (days > PLAN_LIMITS.maxDays) {
        errors.endDate = `Un plan puede durar como máximo ${PLAN_LIMITS.maxDays} días.`;
      }
    }
  }
  if (config.mealTypes.length === 0) errors.mealTypes = 'Elige al menos un tipo de comida.';
  const { durationMin, durationMax } = config.filters;
  if (durationMin !== null && durationMax !== null && durationMin > durationMax) {
    errors.durationMax = 'La duración máxima no puede ser menor que la mínima.';
  }
  const name = config.name.trim();
  if (name === '') errors.name = 'Escribe el nombre del plan.';
  else if (name.length > PLAN_LIMITS.nameMax) {
    errors.name = `El nombre debe tener máximo ${PLAN_LIMITS.nameMax} caracteres.`;
  }
  return errors;
}

const slotKey = planSlotKey;

type MealsRange = NonNullable<PlanDraft['mealsFor']>;

/**
 * The meals still belong to this configuration, so the review can be opened
 * again without generating: generated for the same dates, every one inside
 * them, no slot twice, and using exactly the meal types the configuration
 * has (adding or removing slots in the review keeps those in step). Drafts
 * from before slots could be removed did not record the dates: there, every
 * day must have a meal.
 */
function mealsMatch(
  config: PlanDraftConfig,
  meals: readonly PlanDraftMeal[] | null,
  mealsFor: MealsRange | null | undefined,
): boolean {
  if (
    !meals ||
    meals.length === 0 ||
    !isPlanDate(config.startDate) ||
    !isPlanDate(config.endDate)
  ) {
    return false;
  }
  const dates = listPlanDates(config.startDate, config.endDate);
  const sameRange = mealsFor
    ? mealsFor.startDate === config.startDate && mealsFor.endDate === config.endDate
    : dates.every((date) => meals.some((meal) => meal.date === date));
  const slots = new Set(meals.map(slotKey));
  const used = new Set(meals.map((meal) => meal.mealType));
  return (
    sameRange &&
    slots.size === meals.length &&
    meals.every((meal) => meal.date >= config.startDate && meal.date <= config.endDate) &&
    used.size === config.mealTypes.length &&
    config.mealTypes.every((mealType) => used.has(mealType))
  );
}

function StepHeading({
  step,
  title,
  ref,
}: {
  step: number;
  title: string;
  ref: Ref<HTMLHeadingElement>;
}) {
  return (
    <div>
      <p className="text-sm font-semibold text-fg-muted">Paso {step} de 3</p>
      <h2 ref={ref} tabIndex={-1} className="mt-1 rounded-sm text-xl text-fg">
        {title}
      </h2>
    </div>
  );
}

interface PlanWizardProps {
  /** Draft to continue; null starts from scratch. */
  initialDraft: PlanDraft | null;
  recipes: readonly LocalRecipe[];
  mealTypes: readonly LocalMealType[];
  /** Move focus to the step when it appears (the wizard replaced another view). */
  focusOnMount: boolean;
}

function PlanWizard({ initialDraft, recipes, mealTypes, focusOnMount }: PlanWizardProps) {
  const { plans, planDrafts } = useWorkspace();
  const router = useRouter();
  const network = useNetwork();
  const { announce, region } = useAnnouncer();
  const today = localDateKey(new Date());

  const [config, setConfig] = useState<PlanDraftConfig>(
    () => initialDraft?.config ?? defaultConfig(today),
  );
  const [meals, setMeals] = useState<PlanDraftMeal[] | null>(() => initialDraft?.meals ?? null);
  const [mealsFor, setMealsFor] = useState<MealsRange | null>(() => initialDraft?.mealsFor ?? null);
  const [phase, setPhase] = useState<Phase>(() =>
    initialDraft?.step === 'review' &&
    mealsMatch(initialDraft.config, initialDraft.meals, initialDraft.mealsFor)
      ? 'review'
      : 'configure',
  );
  /** The draft exists from the first generation on; from then every change is saved. */
  const [started, setStarted] = useState(initialDraft !== null);
  const [generation, setGeneration] = useState<GeneratePlanResult | null>(null);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [isRegenerating, setRegenerating] = useState(false);
  const [isDiscarding, setDiscarding] = useState(false);
  const [isAccepting, setAccepting] = useState(false);
  const [acceptError, setAcceptError] = useState<string | null>(null);

  const heading = useRef<HTMLHeadingElement | null>(null);
  const summary = useRef<HTMLDivElement | null>(null);
  const acceptAlert = useRef<HTMLDivElement | null>(null);
  const shouldFocus = useRef(focusOnMount);
  /** False once the draft has been accepted or discarded: nothing may bring it back. */
  const keepsDraft = useRef(true);

  const names = useMemo(() => new Map(mealTypes.map((item) => [item.key, item.name])), [mealTypes]);
  const mealTypeOptions = useMemo<ChipOption[]>(
    () => mealTypes.map((item) => ({ value: item.key, label: item.name })),
    [mealTypes],
  );

  useEffect(() => {
    if (!started || !keepsDraft.current) return;
    void planDrafts
      .save({ config, meals, mealsFor, step: phase === 'review' && meals ? 'review' : 'configure' })
      // The draft is a convenience: failing to store it must not break the wizard.
      .catch(() => undefined);
  }, [started, config, meals, mealsFor, phase, planDrafts]);

  useEffect(() => {
    if (shouldFocus.current) heading.current?.focus();
    shouldFocus.current = true;
  }, [phase]);

  // In the review the slots are the meals: the plan's meal types are the ones
  // they use (a meal type added to a day joins; one no day has leaves).
  const catalogKeys = useMemo(() => mealTypes.map((item) => item.key), [mealTypes]);
  useEffect(() => {
    if (phase !== 'review' || !meals) return;
    const types = planMealTypesOf(meals, catalogKeys);
    setConfig((current) =>
      types.length === 0 ||
      (types.length === current.mealTypes.length &&
        types.every((type, index) => current.mealTypes[index] === type))
        ? current
        : withChange(current, { mealTypes: types }),
    );
  }, [phase, meals, catalogKeys]);

  const change = (patch: Partial<PlanDraftConfig>) => {
    setConfig((current) => withChange(current, patch));
  };

  const run = (allowRepeats: boolean) => {
    const dates = listPlanDates(config.startDate, config.endDate);
    const result = generatePlan({
      dates,
      mealTypes: config.mealTypes,
      candidates: recipes,
      filters: config.filters,
      allowRepeats,
    });
    setGeneration(result);
    setStarted(true);
    setAcceptError(null);
    const filled = result.meals.filter((meal) => meal.recipeUid !== null).length;
    if (filled === 0 || (result.shortage && !allowRepeats)) {
      setMeals(null);
      setPhase('shortage');
      return;
    }
    setMeals(result.meals);
    setMealsFor({ startDate: config.startDate, endDate: config.endDate });
    setPhase('review');
    announce(
      `Plan generado: ${plural(filled, 'comida', 'comidas')} en ${formatPlanLength(config.startDate, config.endDate)}`,
    );
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const found = validate(config);
    setErrors(found);
    if (Object.keys(found).length > 0) {
      // After the summary has been drawn.
      setTimeout(() => summary.current?.focus(), 0);
      return;
    }
    if (meals) setRegenerating(true);
    else run(false);
  };

  const accept = async () => {
    if (!meals) return;
    const name = config.name.trim();
    if (name === '' || name.length > PLAN_LIMITS.nameMax) {
      setErrors({ name: validate(config).name });
      document.getElementById(FIELD_IDS.name)?.focus();
      return;
    }
    setAccepting(true);
    setAcceptError(null);
    keepsDraft.current = false;
    try {
      const plan = await plans.accept({
        name,
        planType: config.planType,
        startDate: config.startDate,
        endDate: config.endDate,
        mealTypes: config.mealTypes,
        filters: config.filters,
        meals,
      } as PlanInput);
      showToast({
        variant: 'success',
        message: network.connected
          ? 'Plan creado'
          : 'Plan creado en este dispositivo. Se enviará al reconectar.',
      });
      // Next: what is already at home and what else to buy (USER_FLOWS §6).
      router.replace(pantryReviewHref(plan.uid, { fromNewPlan: true }));
    } catch (error) {
      keepsDraft.current = true;
      setAccepting(false);
      setAcceptError(
        error instanceof PlanRecipesUnavailableError
          ? `${plural(error.slots.length, 'receta del plan ya no está disponible', 'recetas del plan ya no están disponibles')}. Cámbialas o deja esos espacios vacíos.`
          : 'No pudimos guardar el plan. Tu borrador sigue en este dispositivo; inténtalo de nuevo en un momento.',
      );
      setTimeout(() => acceptAlert.current?.focus(), 0);
    }
  };

  const summaryItems: SummaryItem[] = (Object.keys(FIELD_IDS) as FieldName[]).flatMap((field) =>
    errors[field] ? [{ fieldId: FIELD_IDS[field], message: errors[field] }] : [],
  );
  const validDates = isPlanDate(config.startDate) && isPlanDate(config.endDate);
  const filtered = hasPlanFilters(config.filters);
  const emptyNames = (generation?.emptyMealTypes ?? []).map((key) => mealTypeName(names, key));
  const catalogOrder = catalogKeys;
  // In the review, from the meals as they are now: slots added or removed change them.
  const emptyInReview = meals
    ? mealTypesWithoutCandidates(config.mealTypes, recipes, config.filters)
        .filter((key) => meals.some((meal) => meal.mealType === key && meal.recipeUid === null))
        .map((key) => mealTypeName(names, key))
    : [];
  const repeatsInReview =
    generation?.hasRepeats === true &&
    meals !== null &&
    new Set(meals.flatMap((meal) => meal.recipeUid ?? [])).size <
      meals.filter((meal) => meal.recipeUid !== null).length;

  /**
   * Changes the slots of the plan in review, from the latest meals (an
   * "undo" may run after other changes); the meal types follow them.
   */
  const writeMeals = (edit: (current: PlanDraftMeal[]) => PlanDraftMeal[]) => {
    setAcceptError(null);
    setMeals((current) => sortPlanMeals(edit(current ?? []), catalogOrder));
  };

  const discardDialog = (
    <ConfirmDialog
      isOpen={isDiscarding}
      onOpenChange={setDiscarding}
      title="¿Descartar este plan?"
      confirmLabel="Descartar plan"
      confirmingLabel="Descartando…"
      onConfirm={async () => {
        keepsDraft.current = false;
        try {
          await planDrafts.discard();
        } catch (error) {
          keepsDraft.current = true;
          throw error;
        }
        router.replace('/despensa/');
      }}
    >
      Se perderá lo que llevas armado. Tus recetas no se tocan.
    </ConfirmDialog>
  );

  const regenerateDialog = (
    <ConfirmDialog
      isOpen={isRegenerating}
      onOpenChange={setRegenerating}
      title="¿Generar todo el plan de nuevo?"
      confirmLabel="Generar de nuevo"
      icon={<Shuffle size={24} />}
      onConfirm={() => run(false)}
    >
      Se reemplazarán todas las recetas, también las que elegiste a mano.
    </ConfirmDialog>
  );

  if (phase === 'shortage' && generation) {
    const nothing = generation.meals.every((meal) => meal.recipeUid === null);
    return (
      <div className="mt-5 flex max-w-180 flex-col gap-5">
        {region}
        <StepHeading
          step={2}
          ref={heading}
          title={
            nothing ? 'Te faltan recetas para este plan' : 'No hay suficientes recetas distintas'
          }
        />
        {nothing ? (
          <p className="text-base text-fg">
            {filtered
              ? `Ninguna receta de ${listText(emptyNames)} cumple los filtros.`
              : `No hay recetas de: ${listText(emptyNames)}.`}{' '}
            Agrega alguna, quita filtros o cambia los tipos de comida.
          </p>
        ) : (
          <Alert
            variant="warning"
            announce="none"
            title={
              generation.shortage?.missing === 1
                ? 'Falta 1 receta para llenar el plan sin repetir'
                : `Faltan ${generation.shortage?.missing ?? 0} recetas para llenar el plan sin repetir`
            }
          >
            <ul className="flex list-disc flex-col gap-1 pl-4">
              {generation.shortage?.mealTypes.map((item) => (
                <li key={item.mealType}>
                  {mealTypeName(names, item.mealType)}:{' '}
                  {item.missing === 1 ? 'falta 1' : `faltan ${item.missing}`} de {item.slots}
                </li>
              ))}
            </ul>
            <p className="mt-2">
              Puedes continuar y repetir algunas recetas, o volver y cambiar los filtros.
            </p>
            {emptyNames.length > 0 ? (
              <p className="mt-2">
                Además, no hay recetas de {listText(emptyNames)}
                {filtered ? ' que cumplan los filtros' : ''}: esos espacios quedarán vacíos y podrás
                llenarlos a mano.
              </p>
            ) : null}
          </Alert>
        )}
        <div className="flex flex-col gap-2 sm:flex-row">
          {nothing ? (
            <ButtonLink
              href="/recetas/nueva/"
              icon={<Plus aria-hidden="true" size={20} />}
              className="w-full sm:w-auto"
            >
              Crear receta
            </ButtonLink>
          ) : (
            <Button onPress={() => run(true)} className="w-full sm:w-auto">
              Continuar con repeticiones
            </Button>
          )}
          <Button
            variant="secondary"
            onPress={() => setPhase('configure')}
            className="w-full sm:w-auto"
          >
            Modificar filtros
          </Button>
        </div>
      </div>
    );
  }

  if (phase === 'review' && meals) {
    return (
      <div className="mt-5 flex flex-col gap-5">
        {region}
        <StepHeading step={3} ref={heading} title="Revisa tu plan" />
        <p className="max-w-[65ch] text-base text-fg-muted">
          Plan {formatPlanRange(config.startDate, config.endDate)}. Cambia la receta de cualquier
          espacio: búscala por nombre o genera otra al azar. También puedes agregar una comida a un
          día o quitar las que no quieras. Lo que hagas se guarda en este dispositivo hasta que
          aceptes el plan.
        </p>

        {emptyInReview.length > 0 ? (
          <Alert variant="info" announce="none">
            No hay recetas de {listText(emptyInReview)}
            {filtered ? ' que cumplan los filtros' : ''}. Esos espacios quedaron vacíos; puedes
            llenarlos a mano.
          </Alert>
        ) : null}
        {repeatsInReview ? (
          <Alert variant="info" announce="none">
            Algunas recetas se repiten porque no había suficientes distintas.
          </Alert>
        ) : null}

        <TextField
          id={FIELD_IDS.name}
          label="Nombre del plan"
          maxLength={PLAN_LIMITS.nameMax}
          autoComplete="off"
          value={config.name}
          errorMessage={errors.name}
          onChange={(event) => {
            setErrors((current) => ({ ...current, name: undefined }));
            change({ name: event.target.value, nameEdited: true });
          }}
          className="max-w-120"
        />

        <PlanGrid
          startDate={config.startDate}
          endDate={config.endDate}
          mealTypes={config.mealTypes}
          mealTypeNames={names}
          meals={meals}
          recipes={recipes}
          filters={config.filters}
          today={today}
          onChange={(slot, recipeUid) => {
            setAcceptError(null);
            setMeals((current) =>
              (current ?? []).map((meal) =>
                slotKey(meal) === slotKey(slot) ? { ...meal, recipeUid } : meal,
              ),
            );
          }}
          onAdd={(slot, recipeUid) => {
            writeMeals((current) => [
              ...current.filter((meal) => slotKey(meal) !== slotKey(slot)),
              // Only a repeated slot ("Complemento") carries its seq; missing reads as 0.
              slot.seq
                ? { date: slot.date, mealType: slot.mealType, seq: slot.seq, recipeUid }
                : { date: slot.date, mealType: slot.mealType, recipeUid },
            ]);
          }}
          onRemove={(slot) => {
            // The plan keeps at least one meal.
            writeMeals((current) =>
              current.length <= 1
                ? current
                : current.filter((meal) => slotKey(meal) !== slotKey(slot)),
            );
          }}
        />

        {acceptError ? (
          <Alert ref={acceptAlert} tabIndex={-1} variant="error">
            {acceptError}
          </Alert>
        ) : null}

        <div className="flex flex-col gap-2 md:flex-row md:flex-wrap">
          <Button
            onPress={() => void accept()}
            isLoading={isAccepting}
            loadingLabel="Guardando…"
            className="w-full md:w-auto"
          >
            Aceptar plan
          </Button>
          <Button
            variant="secondary"
            icon={<Shuffle aria-hidden="true" size={20} />}
            isDisabled={isAccepting}
            onPress={() => setRegenerating(true)}
            className="w-full md:w-auto"
          >
            Generar todo de nuevo
          </Button>
          <Button
            variant="secondary"
            isDisabled={isAccepting}
            onPress={() => setPhase('configure')}
            className="w-full md:w-auto"
          >
            Cambiar configuración
          </Button>
          <Button
            variant="ghost"
            isDisabled={isAccepting}
            onPress={() => setDiscarding(true)}
            className="w-full md:w-auto"
          >
            Descartar plan
          </Button>
        </div>
        {regenerateDialog}
        {discardDialog}
      </div>
    );
  }

  const canReturn = mealsMatch(config, meals, mealsFor);

  return (
    <form noValidate onSubmit={submit} className="mt-5 flex max-w-180 flex-col gap-6">
      {region}
      <StepHeading step={1} ref={heading} title="Configura tu plan" />
      <FormErrorSummary ref={summary} items={summaryItems} />

      <SegmentedControl
        label="Tipo de plan"
        options={TYPE_OPTIONS}
        value={config.planType}
        onChange={(planType) => change({ planType })}
      />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <DateField
          id={FIELD_IDS.startDate}
          label="Empieza"
          value={config.startDate}
          errorMessage={errors.startDate}
          description={isPlanDate(config.startDate) ? formatLongDate(config.startDate) : undefined}
          onChange={(startDate) => {
            setErrors((current) => ({ ...current, startDate: undefined }));
            change({ startDate });
          }}
        />
        {config.planType === 'custom' ? (
          <DateField
            id={FIELD_IDS.endDate}
            label="Termina"
            value={config.endDate}
            min={isPlanDate(config.startDate) ? config.startDate : undefined}
            max={
              isPlanDate(config.startDate)
                ? addDays(config.startDate, PLAN_LIMITS.maxDays - 1)
                : undefined
            }
            errorMessage={errors.endDate}
            description={
              validDates && config.endDate >= config.startDate
                ? `${formatLongDate(config.endDate)} · ${formatPlanLength(config.startDate, config.endDate)}`
                : `Máximo ${PLAN_LIMITS.maxDays} días.`
            }
            onChange={(endDate) => {
              setErrors((current) => ({ ...current, endDate: undefined }));
              change({ endDate });
            }}
          />
        ) : config.planType === 'week' && validDates ? (
          <p className="self-end text-sm text-fg-muted sm:pb-3">
            Termina el {formatLongDate(config.endDate)}.
          </p>
        ) : null}
      </div>

      <div id={FIELD_IDS.mealTypes} tabIndex={-1} className="rounded-sm">
        <ChipGroup
          label="Tipos de comida"
          description="Elige al menos uno. Cada día del plan tendrá un espacio por tipo."
          options={mealTypeOptions}
          value={config.mealTypes}
          errorMessage={errors.mealTypes}
          onChange={(selected) => {
            setErrors((current) => ({ ...current, mealTypes: undefined }));
            // Always in the order of the catalog, whatever the order of the clicks.
            change({
              mealTypes: mealTypes.map((item) => item.key).filter((key) => selected.includes(key)),
            });
          }}
        />
      </div>

      <fieldset className="flex min-w-0 flex-col gap-5 rounded-lg border border-line p-4">
        <legend className="px-1 text-base font-semibold text-fg">
          Filtros <span className="font-normal text-fg-muted">(opcional)</span>
        </legend>
        <p className="text-sm text-fg-muted">
          Solo entran las recetas que los cumplan. Una receta sin ese dato queda fuera.
        </p>
        <fieldset className="flex min-w-0 flex-col gap-2">
          <legend className="mb-2 text-sm font-medium text-fg">Duración en minutos</legend>
          <div className="grid grid-cols-2 gap-3">
            <NumberField
              label="Desde"
              isOptional
              hideStepper
              minValue={RECIPE_LIMITS.durationMin}
              maxValue={RECIPE_LIMITS.durationMax}
              value={config.filters.durationMin}
              onChange={(durationMin) => change({ filters: { ...config.filters, durationMin } })}
            />
            <NumberField
              id={FIELD_IDS.durationMax}
              label="Hasta"
              isOptional
              hideStepper
              minValue={RECIPE_LIMITS.durationMin}
              maxValue={RECIPE_LIMITS.durationMax}
              value={config.filters.durationMax}
              errorMessage={errors.durationMax}
              onChange={(durationMax) => {
                setErrors((current) => ({ ...current, durationMax: undefined }));
                change({ filters: { ...config.filters, durationMax } });
              }}
            />
          </div>
        </fieldset>
        <ChipGroup
          label="Dificultad"
          options={DIFFICULTY_OPTIONS}
          value={config.filters.difficulties}
          onChange={(next) =>
            change({ filters: { ...config.filters, difficulties: next as RecipeDifficulty[] } })
          }
        />
        <ChipGroup
          label="Costo"
          options={COST_OPTIONS}
          value={config.filters.costs}
          onChange={(next) =>
            change({ filters: { ...config.filters, costs: next as RecipeCost[] } })
          }
        />
      </fieldset>

      <TextField
        id={FIELD_IDS.name}
        label="Nombre del plan"
        description="Te proponemos uno con las fechas; cámbialo si quieres."
        maxLength={PLAN_LIMITS.nameMax}
        autoComplete="off"
        value={config.name}
        errorMessage={errors.name}
        onChange={(event) => {
          setErrors((current) => ({ ...current, name: undefined }));
          change({ name: event.target.value, nameEdited: true });
        }}
      />

      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
        <Button type="submit" className="w-full sm:w-auto">
          Generar plan
        </Button>
        {canReturn ? (
          <Button
            variant="secondary"
            onPress={() => setPhase('review')}
            className="w-full sm:w-auto"
          >
            Volver a la revisión
          </Button>
        ) : null}
        {started ? (
          <Button variant="ghost" onPress={() => setDiscarding(true)} className="w-full sm:w-auto">
            Descartar plan
          </Button>
        ) : null}
      </div>
      {regenerateDialog}
      {discardDialog}
    </form>
  );
}

function NewPlanLoading() {
  return (
    <>
      <PageHeader title="Nuevo plan" back={BACK} />
      <SkeletonGroup label="Cargando…" className="mt-6 flex max-w-180 flex-col gap-6">
        <Skeleton className="h-12 w-full rounded-md" />
        <SkeletonText />
        <SkeletonText />
      </SkeletonGroup>
    </>
  );
}

/**
 * /despensa/nuevo/ (USER_FLOWS §5, TASKS 4.5–4.8): configure, generate, review
 * and accept a plan. The plan in progress lives in `planDrafts`: it is offered
 * again after closing the app, and accepting it works offline.
 */
export function NewPlanScreen() {
  const { planDrafts } = useWorkspace();
  const recipes = usePlanRecipes();
  const mealTypes = useMealTypes();
  const liveDraft = usePlanDraft();
  /** The draft found when the screen opened; later saves of the wizard do not change it. */
  const [found, setFound] = useState<{ draft: PlanDraft | null } | null>(null);
  const [choice, setChoice] = useState<'resume' | 'fresh' | null>(null);
  const [isDiscarding, setDiscarding] = useState(false);

  if (found === null && liveDraft !== undefined) setFound({ draft: liveDraft });

  if (found === null || recipes === undefined || mealTypes === undefined) {
    return <NewPlanLoading />;
  }

  if (recipes.length === 0) {
    return (
      <>
        <PageHeader title="Nuevo plan" back={BACK} />
        <EmptyState
          icon={<CookingPot aria-hidden="true" />}
          title="Primero necesitas recetas"
          action={
            <>
              <ButtonLink href="/recetas/nueva/" icon={<Plus aria-hidden="true" size={20} />}>
                Crear receta
              </ButtonLink>
              <ButtonLink href="/buscar/" variant="link">
                Buscar recetas
              </ButtonLink>
            </>
          }
        >
          Los planes se arman con tus recetas y con las que guardas de otras personas.
        </EmptyState>
      </>
    );
  }

  if (found.draft && choice === null) {
    const { config } = found.draft;
    const dated = isPlanDate(config.startDate) && isPlanDate(config.endDate);
    return (
      <>
        <PageHeader title="Nuevo plan" back={BACK} />
        <section
          aria-labelledby="resume-plan-title"
          className="mt-6 flex max-w-180 flex-col gap-4 rounded-lg border border-line bg-surface p-5"
        >
          <h2 id="resume-plan-title" className="text-xl text-fg">
            Tienes un plan sin terminar
          </h2>
          <p className="text-base text-fg">
            «{config.name}»{dated ? `, ${formatPlanRange(config.startDate, config.endDate)}` : ''}.
            Se quedó guardado en este dispositivo.
          </p>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Button onPress={() => setChoice('resume')} className="w-full sm:w-auto">
              Continuar plan
            </Button>
            <Button
              variant="secondary"
              isLoading={isDiscarding}
              loadingLabel="Descartando…"
              onPress={() => {
                setDiscarding(true);
                void planDrafts
                  .discard()
                  .catch(() => undefined)
                  .then(() => setChoice('fresh'));
              }}
              className="w-full sm:w-auto"
            >
              Descartar y empezar de nuevo
            </Button>
          </div>
        </section>
      </>
    );
  }

  return (
    <>
      <PageHeader title="Nuevo plan" back={BACK} />
      <PlanWizard
        initialDraft={choice === 'resume' ? found.draft : null}
        recipes={recipes}
        mealTypes={mealTypes}
        focusOnMount={choice !== null}
      />
    </>
  );
}
