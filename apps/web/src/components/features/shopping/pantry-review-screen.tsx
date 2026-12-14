'use client';

import {
  QUANTITY_ERROR_MESSAGES,
  RECIPE_LIMITS,
  cleanText,
  formatShoppingQuantity,
  parseQuantity,
} from '@despensa/shared';
import { ingredientDataSchema, storeDataSchema, unitDataSchema } from '@despensa/validation';
import {
  CircleHelp,
  ClipboardCheck,
  Pencil,
  Plus,
  SearchX,
  ShoppingBasket,
  Store,
  Trash2,
  Undo2,
  UserRound,
} from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  Button,
  ButtonLink,
  ComboBox,
  EMPTY_COMBO_VALUE,
  EmptyState,
  IconButton,
  QuantityField,
  Skeleton,
  SkeletonGroup,
  cx,
  plural,
  showToast,
  useAnnouncer,
  type ComboBoxOption,
  type ComboBoxValue,
} from '@/components/ui';
import {
  useIngredientOptions,
  usePlan,
  useShoppingList,
  useStores,
  useUnitOptions,
  useWorkspace,
  type CatalogRef,
  type LocalPlan,
  type LocalShoppingItem,
  type ManualShoppingItemInput,
  type PlanShoppingList,
} from '@/data';
import { PageHeader } from '../shell/page-header';
import {
  MANUAL_ITEM_LABEL,
  excludedRows,
  shoppingListHref,
  shoppingSections,
  type ShoppingRow,
} from './shopping-text';

const TITLE = 'Revisa tu despensa';
const BUY_TITLE_ID = 'pantry-review-buy';
const HOME_TITLE_ID = 'pantry-review-home';
const FORM_TITLE_ID = 'pantry-review-form';

const FIELD_IDS = {
  ingredient: 'despensa-extra-ingrediente',
  quantity: 'despensa-extra-cantidad',
  unit: 'despensa-extra-unidad',
  store: 'despensa-extra-tienda',
} as const;
type ExtraField = keyof typeof FIELD_IDS;

/** The form "Agregar a la lista", as typed. */
export interface ExtraValues {
  ingredient: ComboBoxValue;
  /** As typed: "1 1/2". */
  quantity: string;
  unit: ComboBoxValue;
  store: ComboBoxValue;
}

type ExtraErrors = Partial<Record<ExtraField, string>>;

const EMPTY_EXTRA: ExtraValues = {
  ingredient: EMPTY_COMBO_VALUE,
  quantity: '',
  unit: EMPTY_COMBO_VALUE,
  store: EMPTY_COMBO_VALUE,
};

function firstIssue(result: { success: boolean; error?: { issues: Array<{ message: string }> } }) {
  return result.success ? undefined : result.error?.issues[0]?.message;
}

/**
 * Checks the form with the same rules a recipe line follows: an ingredient
 * and a unit (existing, or a valid new name), a quantity the fraction parser
 * reads, and, optionally, a store.
 */
export function validateExtra(values: ExtraValues): ExtraErrors {
  const errors: ExtraErrors = {};
  const ingredient = cleanText(values.ingredient.text);
  if (ingredient === '') errors.ingredient = 'Escribe el ingrediente.';
  else if (values.ingredient.uid === null) {
    errors.ingredient = firstIssue(ingredientDataSchema.safeParse({ name: ingredient }));
  }
  const quantity = parseQuantity(values.quantity);
  if (!quantity.ok) errors.quantity = QUANTITY_ERROR_MESSAGES[quantity.error];
  const unit = cleanText(values.unit.text);
  if (unit === '') errors.unit = 'Elige o escribe la unidad.';
  else if (values.unit.uid === null) {
    errors.unit = firstIssue(unitDataSchema.safeParse({ name: unit }));
  }
  const store = cleanText(values.store.text);
  if (store !== '' && values.store.uid === null) {
    errors.store = firstIssue(storeDataSchema.safeParse({ name: store }));
  }
  return Object.fromEntries(Object.entries(errors).filter(([, message]) => message)) as ExtraErrors;
}

function reference(value: ComboBoxValue): CatalogRef {
  const name = cleanText(value.text);
  return value.uid ? { uid: value.uid, name } : { name };
}

/** What the repository receives. Only call it with values that passed `validateExtra`. */
function toInput(values: ExtraValues): ManualShoppingItemInput {
  const quantity = parseQuantity(values.quantity);
  if (!quantity.ok) throw new Error('toInput() needs validated values.');
  return {
    ingredient: reference(values.ingredient),
    quantity: quantity.value,
    unit: reference(values.unit),
    store: cleanText(values.store.text) === '' ? null : reference(values.store),
  };
}

/** The form filled with a product added by hand, to change it. */
function itemToValues(
  item: LocalShoppingItem,
  units: readonly ComboBoxOption[] | undefined,
): ExtraValues {
  const unitName = units?.find((unit) => unit.uid === item.unitUid)?.name ?? item.unitName;
  return {
    ingredient: { text: item.ingredientName, uid: item.ingredientUid },
    quantity: formatShoppingQuantity(item.quantity, item.unitUid),
    unit: { text: unitName, uid: item.unitUid },
    store:
      item.storeUid && item.storeName
        ? { text: item.storeName, uid: item.storeUid }
        : EMPTY_COMBO_VALUE,
  };
}

function ProductText({ row }: { row: ShoppingRow }) {
  return (
    <span className="min-w-0 text-base wrap-anywhere text-fg">
      <span className="font-semibold tabular-nums">{row.text.amount}</span> {row.text.ingredient}
    </span>
  );
}

/** Where a product comes from, in one muted line. */
function ProductOrigin({ row }: { row: ShoppingRow }) {
  return row.isManual ? (
    <span className="flex items-center gap-1 text-sm text-fg-muted">
      <UserRound aria-hidden="true" size={16} />
      {MANUAL_ITEM_LABEL}
    </span>
  ) : row.recipeNames.length > 0 ? (
    <span className="text-sm wrap-anywhere text-fg-muted">Para: {row.recipeNames.join(', ')}</span>
  ) : null;
}

interface ReviewProps {
  plan: LocalPlan;
  shopping: PlanShoppingList;
  fromNewPlan: boolean;
}

function PantryReview({ plan, shopping, fromNewPlan }: ReviewProps) {
  const { shoppingLists } = useWorkspace();
  const { announce, region } = useAnnouncer();
  const ingredients = useIngredientOptions();
  const units = useUnitOptions();
  const stores = useStores();
  const storeOptions = useMemo<ComboBoxOption[] | undefined>(
    () => stores?.map((store) => ({ uid: store.uid, name: store.name })),
    [stores],
  );
  const formId = useId();

  const [values, setValues] = useState<ExtraValues>(EMPTY_EXTRA);
  const [errors, setErrors] = useState<ExtraErrors>({});
  /** Product added by hand being changed; null while adding a new one. */
  const [editing, setEditing] = useState<LocalShoppingItem | null>(null);
  const [isSaving, setSaving] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  /** Element to focus once the lists have been drawn again: a CSS selector. */
  const [focusTarget, setFocusTarget] = useState<string | null>(null);
  const formHeading = useRef<HTMLHeadingElement | null>(null);

  const sections = useMemo(() => shoppingSections(shopping.items), [shopping.items]);
  const atHome = useMemo(() => excludedRows(shopping.items), [shopping.items]);
  const toBuy = sections.flatMap((section) => section.rows);

  useEffect(() => {
    if (!focusTarget) return;
    document.querySelector<HTMLElement>(focusTarget)?.focus();
    setFocusTarget(null);
  }, [focusTarget, shopping.items]);

  const failed = () =>
    showToast({
      variant: 'error',
      message: 'No pudimos cambiar la lista. Inténtalo de nuevo en un momento.',
    });

  /** "No lo necesito" / "Volver a agregar"; focus goes to the next row of the same list. */
  const setExcluded = async (row: ShoppingRow, excluded: boolean) => {
    const from = excluded ? toBuy : atHome;
    const at = from.findIndex((other) => other.uid === row.uid);
    const next = from[at + 1] ?? from[at - 1];
    setBusy(row.uid);
    try {
      await shoppingLists.setExcluded(plan.uid, row.uid, excluded);
      announce(
        excluded
          ? `${row.text.full} pasó a «Ya lo tengo»`
          : `${row.text.full} volvió a la lista para comprar`,
      );
      setFocusTarget(
        next
          ? `[data-review-item="${next.uid}"] [data-review-action]`
          : `#${excluded ? BUY_TITLE_ID : HOME_TITLE_ID}`,
      );
    } catch {
      failed();
    } finally {
      setBusy(null);
    }
  };

  const remove = async (row: ShoppingRow) => {
    setBusy(row.uid);
    try {
      await shoppingLists.removeManual(plan.uid, row.uid);
    } catch {
      failed();
      return;
    } finally {
      setBusy(null);
    }
    if (editing?.uid === row.uid) {
      setEditing(null);
      setValues(EMPTY_EXTRA);
      setErrors({});
    }
    setFocusTarget(`#${BUY_TITLE_ID}`);
    showToast({
      variant: 'info',
      message: `Se eliminó ${row.text.full}`,
      action: {
        label: 'Deshacer',
        onAction: () => {
          void shoppingLists
            .restoreManual(plan.uid, row.item)
            .then(() => announce(`${row.text.full} volvió a la lista`))
            .catch(failed);
        },
      },
    });
  };

  const startEditing = (row: ShoppingRow) => {
    setEditing(row.item);
    setValues(itemToValues(row.item, units));
    setErrors({});
    setFocusTarget(`#${FIELD_IDS.ingredient}`);
  };

  const stopEditing = () => {
    const uid = editing?.uid;
    setEditing(null);
    setValues(EMPTY_EXTRA);
    setErrors({});
    setFocusTarget(uid ? `[data-review-item="${uid}"] [data-review-action]` : null);
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const found = validateExtra(values);
    setErrors(found);
    const first = (Object.keys(FIELD_IDS) as ExtraField[]).find((field) => found[field]);
    if (first) {
      document.getElementById(FIELD_IDS[first])?.focus();
      return;
    }
    setSaving(true);
    try {
      if (editing) await shoppingLists.updateManual(plan.uid, editing.uid, toInput(values));
      else await shoppingLists.addManual(plan.uid, toInput(values));
    } catch {
      setSaving(false);
      failed();
      return;
    }
    setSaving(false);
    const what = `${cleanText(values.quantity)} ${cleanText(values.unit.text)} de ${cleanText(values.ingredient.text)}`;
    announce(editing ? `Se guardó ${what}` : `Se agregó ${what} a la lista`);
    setEditing(null);
    setValues(EMPTY_EXTRA);
    setFocusTarget(`#${FIELD_IDS.ingredient}`);
  };

  const field = (name: ExtraField, patch: Partial<ExtraValues>) => {
    setErrors((current) => ({ ...current, [name]: undefined }));
    setValues((current) => ({ ...current, ...patch }));
  };

  return (
    <>
      <PageHeader title={TITLE} back={{ href: `/despensa/plan/?id=${plan.uid}`, label: plan.name }}>
        {fromNewPlan ? `Tu plan «${plan.name}» quedó guardado. ` : null}
        Quita lo que ya tienes en casa y agrega lo que quieras comprar aunque no venga en las
        recetas.
      </PageHeader>
      {region}

      <div className="mt-6 flex flex-col gap-8">
        <section aria-labelledby={BUY_TITLE_ID} className="flex flex-col gap-4">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3">
            <h2 id={BUY_TITLE_ID} tabIndex={-1} className="rounded-sm text-xl text-fg">
              Para comprar
            </h2>
            <p className="text-sm text-fg-muted tabular-nums">
              {plural(toBuy.length, 'producto', 'productos')}
            </p>
          </div>
          {sections.length === 0 ? (
            <p className="max-w-[65ch] text-base text-fg-muted">
              No hay nada que comprar por ahora. Agrega lo que necesites abajo.
            </p>
          ) : (
            <div className="flex flex-col gap-6">
              {sections.map((section) => (
                <section
                  key={section.key}
                  aria-labelledby={`${formId}-${section.key}`}
                  className="flex flex-col gap-2"
                >
                  <h3
                    id={`${formId}-${section.key}`}
                    className="flex items-center gap-2 font-display text-lg text-fg"
                  >
                    {section.isUnassigned ? (
                      <CircleHelp aria-hidden="true" size={20} className="shrink-0 text-fg-muted" />
                    ) : (
                      <Store aria-hidden="true" size={20} className="shrink-0 text-accent" />
                    )}
                    <span className="wrap-anywhere">{section.title}</span>
                  </h3>
                  <ul
                    aria-labelledby={`${formId}-${section.key}`}
                    className={cx(
                      'rounded-lg bg-surface',
                      section.isUnassigned
                        ? 'border border-dashed border-control'
                        : 'border border-line',
                    )}
                  >
                    {section.rows.map((row) => (
                      <li
                        key={row.uid}
                        data-review-item={row.uid}
                        className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b border-line px-4 py-2 last:border-b-0"
                      >
                        <div className="flex min-w-0 flex-1 basis-56 flex-col">
                          <ProductText row={row} />
                          <ProductOrigin row={row} />
                        </div>
                        {row.isManual ? (
                          <div className="flex shrink-0 gap-1">
                            <IconButton
                              label={`Editar: ${row.text.full}`}
                              icon={<Pencil aria-hidden="true" size={20} />}
                              data-review-action=""
                              isDisabled={busy === row.uid}
                              onPress={() => startEditing(row)}
                            />
                            <IconButton
                              label={`Eliminar: ${row.text.full}`}
                              tone="destructive"
                              icon={<Trash2 aria-hidden="true" size={20} />}
                              isDisabled={busy === row.uid}
                              onPress={() => void remove(row)}
                            />
                          </div>
                        ) : (
                          <Button
                            variant="secondary"
                            size="sm"
                            aria-label={`No lo necesito: ${row.text.full}`}
                            data-review-action=""
                            isLoading={busy === row.uid}
                            loadingLabel="Guardando…"
                            onPress={() => void setExcluded(row, true)}
                          >
                            No lo necesito
                          </Button>
                        )}
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
            </div>
          )}
        </section>

        <section aria-labelledby={HOME_TITLE_ID} className="flex flex-col gap-3">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3">
            <h2 id={HOME_TITLE_ID} tabIndex={-1} className="rounded-sm text-xl text-fg">
              Ya lo tengo
            </h2>
            <p className="text-sm text-fg-muted tabular-nums">
              {plural(atHome.length, 'producto', 'productos')}
            </p>
          </div>
          <p className="max-w-[65ch] text-sm text-fg-muted">
            No se compran, no cuentan en el avance y no salen en el PDF ni al imprimir. Se conservan
            aunque cambies las recetas del plan.
          </p>
          {atHome.length === 0 ? (
            <p className="max-w-[65ch] text-base text-fg-muted">
              Nada por ahora. Lo que marques con «No lo necesito» aparece aquí.
            </p>
          ) : (
            <ul
              aria-labelledby={HOME_TITLE_ID}
              className="rounded-lg border border-line bg-surface"
            >
              {atHome.map((row) => (
                <li
                  key={row.uid}
                  data-review-item={row.uid}
                  className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b border-line px-4 py-2 last:border-b-0"
                >
                  <div className="flex min-w-0 flex-1 basis-56 flex-col">
                    <span className="text-fg-muted">
                      <ProductText row={row} />
                    </span>
                    {row.item.storeName ? (
                      <span className="text-sm text-fg-muted">{row.item.storeName}</span>
                    ) : null}
                  </div>
                  <Button
                    variant="secondary"
                    size="sm"
                    icon={<Undo2 aria-hidden="true" size={16} />}
                    aria-label={`Volver a agregar: ${row.text.full}`}
                    data-review-action=""
                    isLoading={busy === row.uid}
                    loadingLabel="Guardando…"
                    onPress={() => void setExcluded(row, false)}
                  >
                    Volver a agregar
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section aria-labelledby={FORM_TITLE_ID} className="flex max-w-180 flex-col gap-3">
          <h2 ref={formHeading} id={FORM_TITLE_ID} className="text-xl text-fg">
            {editing ? 'Editar producto' : 'Agregar a la lista'}
          </h2>
          <p className="max-w-[65ch] text-sm text-fg-muted">
            {editing
              ? `Cambia ${editing.ingredientName.toLocaleLowerCase('es-MX')}: la lista lo conserva aunque cambies las recetas.`
              : 'Algo extra que no viene en las recetas, como un poco de pimienta para darle sazón. Se queda en tu lista aunque cambies las recetas.'}
          </p>
          <form
            noValidate
            aria-labelledby={FORM_TITLE_ID}
            onSubmit={(event) => void submit(event)}
            className="flex flex-col gap-4 rounded-lg border border-line bg-surface p-4"
          >
            <ComboBox
              id={FIELD_IDS.ingredient}
              label="Ingrediente"
              options={ingredients ?? []}
              isLoading={ingredients === undefined}
              value={values.ingredient}
              maxLength={RECIPE_LIMITS.ingredientNameMax}
              errorMessage={errors.ingredient}
              newValueHint="Se guardará en tu catálogo"
              isDisabled={isSaving}
              onChange={(ingredient) => field('ingredient', { ingredient })}
            />
            <div className="grid grid-cols-[104px_minmax(0,1fr)] gap-3">
              <QuantityField
                id={FIELD_IDS.quantity}
                value={values.quantity}
                errorMessage={errors.quantity}
                isDisabled={isSaving}
                onChange={(quantity) => field('quantity', { quantity })}
              />
              <ComboBox
                id={FIELD_IDS.unit}
                label="Unidad"
                options={units ?? []}
                isLoading={units === undefined}
                value={values.unit}
                maxLength={RECIPE_LIMITS.unitNameMax}
                errorMessage={errors.unit}
                newValueHint="Se guardará en tu catálogo"
                isDisabled={isSaving}
                onChange={(unit) => field('unit', { unit })}
              />
            </div>
            <ComboBox
              id={FIELD_IDS.store}
              label="Dónde comprar"
              isOptional
              options={storeOptions ?? []}
              isLoading={storeOptions === undefined}
              value={values.store}
              maxLength={60}
              errorMessage={errors.store}
              newValueHint="Se guardará en tus tiendas"
              isDisabled={isSaving}
              onChange={(store) => field('store', { store })}
            />
            <div className="flex flex-col gap-2 sm:flex-row">
              <Button
                type="submit"
                variant="secondary"
                icon={editing ? undefined : <Plus aria-hidden="true" size={20} />}
                isLoading={isSaving}
                loadingLabel="Guardando…"
                className="w-full sm:w-auto"
              >
                {editing ? 'Guardar cambios' : 'Agregar a la lista'}
              </Button>
              {editing ? (
                <Button
                  variant="ghost"
                  isDisabled={isSaving}
                  onPress={stopEditing}
                  className="w-full sm:w-auto"
                >
                  Cancelar
                </Button>
              ) : null}
            </div>
          </form>
        </section>

        <div className="border-t border-line pt-6">
          <ButtonLink
            href={shoppingListHref(plan.uid)}
            icon={<ShoppingBasket aria-hidden="true" size={20} />}
            className="w-full sm:w-auto"
          >
            Continuar a la lista de compras
          </ButtonLink>
        </div>
      </div>
    </>
  );
}

function ReviewLoading() {
  return (
    <>
      <PageHeader title={TITLE} />
      <SkeletonGroup label="Cargando lista de compras…" className="mt-6 flex flex-col gap-3">
        {Array.from({ length: 4 }, (_, index) => (
          <Skeleton key={index} className="h-11 w-full rounded-md" />
        ))}
      </SkeletonGroup>
    </>
  );
}

function NoList({ plan }: { plan: LocalPlan }) {
  const { shoppingLists } = useWorkspace();
  const [isGenerating, setGenerating] = useState(false);
  return (
    <>
      <PageHeader
        title={TITLE}
        back={{ href: `/despensa/plan/?id=${plan.uid}`, label: plan.name }}
      />
      <EmptyState
        icon={<ClipboardCheck aria-hidden="true" />}
        title="Este plan todavía no tiene lista de compras"
        action={
          <Button
            icon={<ShoppingBasket aria-hidden="true" size={20} />}
            isLoading={isGenerating}
            loadingLabel="Generando…"
            onPress={() => {
              setGenerating(true);
              void shoppingLists
                .regenerate(plan.uid)
                .catch(() =>
                  showToast({
                    variant: 'error',
                    message: 'No pudimos generar la lista. Inténtalo de nuevo en un momento.',
                  }),
                )
                .finally(() => setGenerating(false));
            }}
          >
            Generar lista
          </Button>
        }
      >
        Genérala para revisar qué ya tienes en casa y qué más quieres comprar.
      </EmptyState>
    </>
  );
}

/**
 * /despensa/revisar/?id=<plan uid> ("Revisa tu despensa", USER_FLOWS §6): the
 * shopping list right after accepting a plan, or opened again from Compras.
 * Products the user already has go to "Ya lo tengo" and stay out of what is
 * bought; extras can be added by hand, changed and deleted. Everything is a
 * local change of the list, queued like any regeneration, so it works offline.
 */
export function PantryReviewScreen() {
  const search = useSearchParams();
  const uid = search.get('id');
  const lookup = usePlan(uid);
  const shopping = useShoppingList(uid ?? '');

  if (lookup.status === 'missing') {
    return (
      <>
        <PageHeader title="Plan no disponible" back={{ href: '/despensa/', label: 'Despensa' }} />
        <EmptyState
          icon={<SearchX aria-hidden="true" />}
          title="Este plan ya no está disponible"
          action={<ButtonLink href="/despensa/">Ver mis planes</ButtonLink>}
        >
          Puede que lo hayas eliminado en este u otro dispositivo.
        </EmptyState>
      </>
    );
  }
  if (lookup.status !== 'found' || shopping === undefined) return <ReviewLoading />;
  if (shopping === null) return <NoList plan={lookup.plan} />;
  return (
    <PantryReview
      plan={lookup.plan}
      shopping={shopping}
      fromNewPlan={search.get('nuevo') === '1'}
    />
  );
}
