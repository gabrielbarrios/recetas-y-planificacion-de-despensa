'use client';

import { localDateKey, shoppingItemsToBuy } from '@despensa/shared';
import {
  Check,
  ChevronDown,
  CircleHelp,
  ClipboardCheck,
  FileDown,
  PartyPopper,
  Printer,
  RefreshCw,
  Share2,
  ShoppingBasket,
  Store,
  UserRound,
  UsersRound,
} from 'lucide-react';
import Link from 'next/link';
import { useId, useMemo, useState } from 'react';
import {
  Alert,
  Button,
  ButtonLink,
  Checkbox,
  Skeleton,
  SkeletonGroup,
  cx,
  showToast,
  useAnnouncer,
} from '@/components/ui';
import {
  useShoppingList,
  useShoppingListOutdated,
  useWorkspace,
  type LocalPlan,
  type LocalShoppingItem,
} from '@/data';
import type { MealTypeNames } from '../plans/plan-text';
import { CheckedByTag } from './checked-by-tag';
import { ShareListDialog, membersText } from './share-list-dialog';
import { ShoppingPrintView } from './shopping-print-view';
import {
  MANUAL_ITEM_LABEL,
  pantryReviewHref,
  progressText,
  shoppingPdfFileName,
  shoppingProgress,
  shoppingSections,
  sourceText,
  type ShoppingRow,
  type ShoppingSection,
} from './shopping-text';

const TITLE_ID = 'shopping-list-title';

interface RowProps {
  row: ShoppingRow;
  mealTypeNames: MealTypeNames;
  onToggle: (item: LocalShoppingItem, checked: boolean) => void;
}

/** One product: its checkbox and, on demand, where it comes from. */
function ProductRow({ row, mealTypeNames, onToggle }: RowProps) {
  const [isOpen, setOpen] = useState(false);
  const panelId = useId();

  return (
    <li
      data-shopping-item={row.uid}
      className="border-b border-line px-4 py-1 last:border-b-0 hover:bg-surface-sunken"
    >
      <div className="flex flex-wrap items-start justify-between gap-x-3">
        <Checkbox
          boxOnly
          isSelected={row.checked}
          onChange={(checked) => onToggle(row.item, checked)}
          className="min-w-0 flex-1 basis-56"
        >
          <span className={cx(row.checked && 'text-fg-muted line-through')}>
            <span className="font-semibold tabular-nums">{row.text.amount}</span>{' '}
            {row.text.ingredient}
          </span>
        </Checkbox>
        {row.checked && row.item.checkedBy ? (
          <span className="ml-9 inline-flex min-h-11 items-center">
            <CheckedByTag username={row.item.checkedBy} />
          </span>
        ) : null}
        {row.isManual ? (
          // Outside the checkbox label: the product reads as itself.
          <p className="ml-9 inline-flex min-h-11 shrink-0 items-center gap-1 text-sm text-fg-muted">
            <UserRound aria-hidden="true" size={16} />
            {MANUAL_ITEM_LABEL}
          </p>
        ) : (
          <button
            type="button"
            aria-expanded={isOpen}
            aria-controls={panelId}
            aria-label={`Ver origen de ${row.text.full}`}
            onClick={() => setOpen((open) => !open)}
            className="ml-9 inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-1 rounded-sm px-1 text-sm font-medium text-link underline underline-offset-[3px] hover:decoration-2"
          >
            Ver origen
            <ChevronDown
              aria-hidden="true"
              size={16}
              className={cx(
                'transition-transform duration-(--duration-fast) motion-reduce:transition-none',
                isOpen && 'rotate-180',
              )}
            />
          </button>
        )}
      </div>
      {row.isManual ? null : (
        <ul
          id={panelId}
          hidden={!isOpen}
          aria-label={`Origen de ${row.text.full}`}
          className="mb-2 ml-9 flex flex-col gap-1 text-sm text-fg-muted"
        >
          {row.item.sources.map((source, index) => (
            <li key={index} className="flex min-h-6 flex-wrap items-center gap-x-2 wrap-anywhere">
              <Link
                href={`/recetas/ver/?id=${source.recipeUid}`}
                className="inline-flex min-h-6 items-center rounded-sm font-medium text-link underline underline-offset-[3px] hover:decoration-2"
              >
                {source.recipeName}
              </Link>
              <span>{sourceText(source, mealTypeNames)}</span>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

interface SectionProps {
  section: ShoppingSection;
  hideChecked: boolean;
  mealTypeNames: MealTypeNames;
  onToggle: (item: LocalShoppingItem, checked: boolean) => void;
}

/** The products of one store (DESIGN_SYSTEM §6.4). */
function StoreSection({ section, hideChecked, mealTypeNames, onToggle }: SectionProps) {
  const headingId = useId();
  const bought = section.rows.filter((row) => row.checked).length;
  const complete = bought === section.rows.length;
  const visible = hideChecked ? section.rows.filter((row) => !row.checked) : section.rows;

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <h3 id={headingId} className="flex items-center gap-2 font-display text-lg text-fg">
          {section.isUnassigned ? (
            <CircleHelp aria-hidden="true" size={20} className="shrink-0 text-fg-muted" />
          ) : (
            <Store aria-hidden="true" size={20} className="shrink-0 text-accent" />
          )}
          <span className="wrap-anywhere">{section.title}</span>
        </h3>
        <p className="flex items-center gap-1 text-sm text-fg-muted tabular-nums">
          {complete ? (
            <>
              <Check aria-hidden="true" size={16} className="text-success-fg" />
              Completo
            </>
          ) : (
            `${bought} de ${section.rows.length}`
          )}
        </p>
      </div>
      {section.isUnassigned ? (
        <p className="text-sm text-fg-muted">
          Ingredientes sin tienda. Puedes asignarla desde la receta.
        </p>
      ) : null}
      {visible.length > 0 ? (
        <ul
          aria-labelledby={headingId}
          className={cx(
            'rounded-lg bg-surface',
            section.isUnassigned ? 'border border-dashed border-control' : 'border border-line',
          )}
        >
          {visible.map((row) => (
            <ProductRow key={row.uid} row={row} mealTypeNames={mealTypeNames} onToggle={onToggle} />
          ))}
        </ul>
      ) : null}
    </section>
  );
}

export interface ShoppingListPanelProps {
  plan: LocalPlan;
  mealTypeNames: MealTypeNames;
}

/**
 * "Compras" of a plan (USER_FLOWS §6, DESIGN_SYSTEM §6.4): the list by store
 * with "Sin asignar" last, a checkbox per product that works offline, where
 * each product comes from, the progress, and the list as a PDF or on paper.
 */
export function ShoppingListPanel({ plan, mealTypeNames }: ShoppingListPanelProps) {
  const { shoppingLists } = useWorkspace();
  const shopping = useShoppingList(plan.uid);
  const outdated = useShoppingListOutdated(plan.uid);
  const { announce, region } = useAnnouncer();
  const [hideChecked, setHideChecked] = useState(false);
  const [isUpdating, setUpdating] = useState(false);
  const [isMakingPdf, setMakingPdf] = useState(false);
  const [isSharing, setSharing] = useState(false);

  const items = shopping?.items;
  const sections = useMemo(() => shoppingSections(items ?? []), [items]);
  // "Ya lo tengo" is neither bought nor counted.
  const { checked: bought, total } = shoppingProgress(items ?? []);
  const atHome = (items?.length ?? 0) - total;
  const today = localDateKey(new Date());

  const heading = (
    <h2 id={TITLE_ID} className="text-xl text-fg">
      Lista de compras
    </h2>
  );

  if (shopping === undefined) {
    return (
      <section aria-labelledby={TITLE_ID} className="flex flex-col gap-4">
        {heading}
        <SkeletonGroup label="Cargando lista de compras…" className="flex flex-col gap-3">
          {Array.from({ length: 4 }, (_, index) => (
            <Skeleton key={index} className="h-11 w-full rounded-md" />
          ))}
        </SkeletonGroup>
      </section>
    );
  }

  const regenerate = async (done: string) => {
    setUpdating(true);
    try {
      await shoppingLists.regenerate(plan.uid);
      showToast({ variant: 'success', message: done });
    } catch {
      showToast({
        variant: 'error',
        message: 'No pudimos actualizar la lista. Inténtalo de nuevo en un momento.',
      });
    } finally {
      setUpdating(false);
    }
  };

  if (shopping === null) {
    return (
      <section aria-labelledby={TITLE_ID} className="flex flex-col gap-4">
        {heading}
        <p className="max-w-[65ch] text-base text-fg-muted">
          Este plan todavía no tiene lista de compras en este dispositivo.
        </p>
        <div>
          <Button
            icon={<ShoppingBasket aria-hidden="true" size={20} />}
            isLoading={isUpdating}
            loadingLabel="Generando…"
            onPress={() => void regenerate('Lista de compras generada')}
            className="w-full sm:w-auto"
          >
            Generar lista
          </Button>
        </div>
      </section>
    );
  }

  const toggle = (item: LocalShoppingItem, checked: boolean) => {
    const next = bought + (checked ? 1 : -1);
    // With "Ocultar comprados" the row goes away: focus moves to the next one.
    let focusNext: string | null = null;
    if (checked && hideChecked) {
      const pending = shoppingItemsToBuy(items ?? []).filter((other) => !other.checked);
      const at = pending.findIndex((other) => other.uid === item.uid);
      focusNext = (pending[at + 1] ?? pending[at - 1])?.uid ?? null;
    }
    void shoppingLists
      .setChecked(item.uid, checked)
      .then(() => {
        announce(
          next === total
            ? `${progressText(next, total)}. Lista completa`
            : progressText(next, total),
        );
        if (checked && hideChecked) {
          const target = focusNext
            ? document.querySelector<HTMLElement>(`[data-shopping-item="${focusNext}"] input`)
            : document.getElementById('shopping-hide-checked')?.querySelector<HTMLElement>('input');
          target?.focus();
        }
      })
      .catch(() => {
        showToast({
          variant: 'error',
          message: 'No pudimos guardar la marca. Inténtalo de nuevo.',
        });
      });
  };

  const downloadPdf = async () => {
    setMakingPdf(true);
    try {
      const { createShoppingListPdf, downloadFile } = await import('./shopping-pdf');
      const bytes = await createShoppingListPdf({
        planName: plan.name,
        startDate: plan.startDate,
        endDate: plan.endDate,
        sections,
        generatedOn: today,
      });
      downloadFile(bytes, shoppingPdfFileName(plan.name), 'application/pdf');
    } catch {
      showToast({ variant: 'error', message: 'No se pudo crear el PDF. Inténtalo de nuevo.' });
    } finally {
      setMakingPdf(false);
    }
  };

  const update = outdated ? (
    <Alert
      variant="info"
      announce="none"
      title="Las recetas de este plan cambiaron"
      actions={
        <Button
          variant="secondary"
          size="sm"
          icon={<RefreshCw aria-hidden="true" size={16} />}
          isLoading={isUpdating}
          loadingLabel="Actualizando…"
          onPress={() => void regenerate('Lista actualizada')}
        >
          Actualizar lista
        </Button>
      }
    >
      La lista se hizo con los ingredientes de antes. Al actualizarla se conserva lo ya comprado
      cuando el producto y su cantidad no cambian, lo que agregaste tú y lo que ya tienes.
    </Alert>
  ) : null;

  const review = (
    <ButtonLink
      href={pantryReviewHref(plan.uid)}
      variant="secondary"
      icon={<ClipboardCheck aria-hidden="true" size={20} />}
    >
      Revisar despensa
    </ButtonLink>
  );
  const atHomeNote =
    atHome > 0 ? (
      <p className="max-w-[65ch] text-sm text-fg-muted">
        {atHome === 1
          ? '1 producto que ya tienes no aparece en la lista.'
          : `${atHome} productos que ya tienes no aparecen en la lista.`}{' '}
        Para volver a agregarlos, usa «Revisar despensa».
      </p>
    ) : null;

  if (total === 0) {
    return (
      <section aria-labelledby={TITLE_ID} className="flex flex-col gap-4">
        {heading}
        {region}
        {update}
        <p className="max-w-[65ch] text-base text-fg-muted">
          {atHome > 0
            ? 'Ya tienes todo lo de esta lista: no hay nada que comprar.'
            : 'Este plan no tiene ingredientes que comprar.'}
        </p>
        {atHomeNote}
        <div>{review}</div>
      </section>
    );
  }

  const complete = bought === total;
  const share = shopping.list.share ?? null;
  const shareNote = share ? (
    <p data-shopping-shared className="flex items-start gap-2 text-sm text-fg-muted">
      <UsersRound aria-hidden="true" size={16} className="mt-0.5 shrink-0" />
      <span>
        Lista compartida por enlace.{' '}
        {share.members.length > 0
          ? `${membersText(share.members.map((member) => member.username))}.`
          : 'Nadie la ha abierto todavía.'}
      </span>
    </p>
  ) : null;

  return (
    <>
      <section aria-labelledby={TITLE_ID} data-print-hidden="" className="flex flex-col gap-5">
        <div className="flex flex-col gap-3">
          {heading}
          <div className="flex max-w-120 flex-col gap-1.5">
            <p data-shopping-progress className="text-sm text-fg-muted tabular-nums">
              {progressText(bought, total)}
            </p>
            <div aria-hidden="true" className="h-1.5 overflow-hidden rounded-full bg-neutral-200">
              <div
                className="h-full rounded-full bg-primary transition-[width] duration-(--duration-base) motion-reduce:transition-none"
                style={{ width: `${(bought / total) * 100}%` }}
              />
            </div>
          </div>
          {region}
          <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
            <Button
              variant="secondary"
              icon={<FileDown aria-hidden="true" size={20} />}
              isLoading={isMakingPdf}
              loadingLabel="Creando PDF…"
              onPress={() => void downloadPdf()}
            >
              Descargar PDF
            </Button>
            <Button
              variant="secondary"
              icon={<Printer aria-hidden="true" size={20} />}
              onPress={() => window.print()}
            >
              Imprimir
            </Button>
            {review}
            <Button
              variant="secondary"
              icon={<Share2 aria-hidden="true" size={20} />}
              onPress={() => setSharing(true)}
            >
              Compartir lista
            </Button>
          </div>
          {shareNote}
          {atHomeNote}
        </div>

        {update}

        <Checkbox id="shopping-hide-checked" isSelected={hideChecked} onChange={setHideChecked}>
          Ocultar comprados
        </Checkbox>

        {complete ? (
          <div className="flex items-start gap-3 rounded-lg border border-success bg-success-soft p-4">
            <PartyPopper aria-hidden="true" size={24} className="shrink-0 text-success" />
            <div>
              <p className="font-display text-lg text-fg">¡Todo comprado!</p>
              <p className="text-base text-fg-muted">Ya tienes lo necesario para este plan.</p>
            </div>
          </div>
        ) : null}

        <div className="flex flex-col gap-6">
          {sections.map((section) => (
            <StoreSection
              key={section.key}
              section={section}
              hideChecked={hideChecked}
              mealTypeNames={mealTypeNames}
              onToggle={toggle}
            />
          ))}
        </div>
      </section>

      <ShareListDialog
        isOpen={isSharing}
        onOpenChange={setSharing}
        list={shopping.list}
        plan={plan}
      />

      <ShoppingPrintView
        planName={plan.name}
        startDate={plan.startDate}
        endDate={plan.endDate}
        sections={sections}
        generatedOn={today}
      />
    </>
  );
}
