'use client';

import type { SharedListItem } from '@despensa/types';
import { CircleHelp, CloudOff, Link2Off, Store } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { useId, useMemo, useState, type ReactNode } from 'react';
import {
  Alert,
  Button,
  ButtonLink,
  Checkbox,
  EmptyState,
  Skeleton,
  SkeletonGroup,
  cx,
  showToast,
  useAnnouncer,
} from '@/components/ui';
import { usePlanUidForShareToken, useSharedList } from '@/data';
import { CheckedByTag } from '../shopping/checked-by-tag';
import {
  describeSharedItem,
  planDatesText,
  progressText,
  sharedSections,
  shoppingListHref,
  type SharedSection,
} from '../shopping/shopping-text';

/** Title of the page when the link no longer leads anywhere. */
export const SHARED_UNAVAILABLE_TITLE = 'Este enlace ya no está disponible';

function Heading({ children }: { children: ReactNode }) {
  return (
    <h1 tabIndex={-1} className="mt-4 text-2xl break-words text-fg md:mt-8 md:text-3xl">
      {children}
    </h1>
  );
}

function Row({
  item,
  onToggle,
}: {
  item: SharedListItem;
  onToggle: (item: SharedListItem, checked: boolean) => void;
}) {
  const text = describeSharedItem(item);
  return (
    <li
      data-shared-item={item.uid}
      className="flex flex-wrap items-center justify-between gap-x-3 border-b border-line px-4 py-1 last:border-b-0"
    >
      <Checkbox
        boxOnly
        isSelected={item.checked}
        onChange={(checked) => onToggle(item, checked)}
        className="min-w-0 flex-1 basis-56"
      >
        <span className={cx(item.checked && 'text-fg-muted line-through')}>
          <span className="font-semibold tabular-nums">{text.amount}</span> {text.ingredient}
        </span>
      </Checkbox>
      {item.checked && item.checkedBy ? (
        <span className="ml-9 inline-flex min-h-11 items-center">
          <CheckedByTag username={item.checkedBy} />
        </span>
      ) : null}
    </li>
  );
}

function Section({
  section,
  hideChecked,
  onToggle,
}: {
  section: SharedSection;
  hideChecked: boolean;
  onToggle: (item: SharedListItem, checked: boolean) => void;
}) {
  const headingId = useId();
  const bought = section.items.filter((item) => item.checked).length;
  const visible = hideChecked ? section.items.filter((item) => !item.checked) : section.items;
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <h2 id={headingId} className="flex items-center gap-2 font-display text-lg text-fg">
          {section.isUnassigned ? (
            <CircleHelp aria-hidden="true" size={20} className="shrink-0 text-fg-muted" />
          ) : (
            <Store aria-hidden="true" size={20} className="shrink-0 text-accent" />
          )}
          <span className="wrap-anywhere">{section.title}</span>
        </h2>
        <p className="text-sm text-fg-muted tabular-nums">
          {bought} de {section.items.length}
        </p>
      </div>
      {visible.length > 0 ? (
        <ul
          aria-labelledby={headingId}
          className={cx(
            'rounded-lg bg-surface',
            section.isUnassigned ? 'border border-dashed border-control' : 'border border-line',
          )}
        >
          {visible.map((item) => (
            <Row key={item.uid} item={item} onToggle={onToggle} />
          ))}
        </ul>
      ) : null}
    </section>
  );
}

/** For the owner: the same list in their plan, where it has everything. */
function OwnerNote({ token }: { token: string }) {
  const planUid = usePlanUidForShareToken(token);
  return (
    <Alert
      variant="info"
      announce="none"
      actions={
        <ButtonLink
          href={planUid ? shoppingListHref(planUid) : '/despensa/'}
          variant="secondary"
          size="sm"
        >
          Ir a Compras
        </ButtonLink>
      }
    >
      Esta es tu lista. Así la ven las personas con quienes la compartiste; en Compras de tu plan
      tienes el PDF, la impresión y la revisión de despensa.
    </Alert>
  );
}

function SharedList({ token }: { token: string }) {
  const { state, toggle, retry } = useSharedList(token);
  const { announce, region } = useAnnouncer();
  const [hideChecked, setHideChecked] = useState(false);
  const items = state.list?.items;
  const sections = useMemo(() => sharedSections(items ?? []), [items]);

  if (state.status === 'unavailable') {
    return (
      <>
        <Heading>{SHARED_UNAVAILABLE_TITLE}</Heading>
        <EmptyState
          icon={<Link2Off aria-hidden="true" />}
          title="No encontramos esta lista"
          action={<ButtonLink href="/despensa/">Ir a Despensa</ButtonLink>}
        >
          Puede que quien la compartió haya dejado de compartirla o eliminado su plan, o que el
          enlace esté incompleto.
        </EmptyState>
      </>
    );
  }

  if (state.status === 'offline') {
    return (
      <>
        <Heading>Lista compartida</Heading>
        <EmptyState
          icon={<CloudOff aria-hidden="true" />}
          title="Sin conexión"
          action={
            <Button variant="secondary" onPress={retry}>
              Reintentar
            </Button>
          }
        >
          La lista compartida se lee de internet y las marcas se envían al momento. Conéctate para
          verla.
        </EmptyState>
      </>
    );
  }

  if (state.status === 'error') {
    return (
      <>
        <Heading>Lista compartida</Heading>
        <Alert
          variant="error"
          className="mt-6 max-w-180"
          actions={
            <Button variant="secondary" size="sm" onPress={retry}>
              Reintentar
            </Button>
          }
        >
          Algo salió mal de nuestro lado. Inténtalo de nuevo en un momento.
        </Alert>
      </>
    );
  }

  if (state.status === 'loading' || !state.list) {
    return (
      <>
        <Heading>Lista compartida</Heading>
        <SkeletonGroup label="Cargando lista compartida…" className="mt-6 flex flex-col gap-3">
          {Array.from({ length: 5 }, (_, index) => (
            <Skeleton key={index} className="h-11 w-full rounded-md" />
          ))}
        </SkeletonGroup>
      </>
    );
  }

  const list = state.list;
  const total = list.items.length;
  const bought = list.items.filter((item) => item.checked).length;

  const onToggle = (item: SharedListItem, checked: boolean) => {
    const next = bought + (checked ? 1 : -1);
    const name = describeSharedItem(item).full;
    // With "Ocultar comprados" the row goes away: focus moves to the next one.
    let focusNext: string | null = null;
    if (checked && hideChecked) {
      const pending = sections
        .flatMap((section) => section.items)
        .filter((other) => !other.checked);
      const at = pending.findIndex((other) => other.uid === item.uid);
      focusNext = (pending[at + 1] ?? pending[at - 1])?.uid ?? null;
    }
    const moveFocus = () => {
      const target = focusNext
        ? document.querySelector<HTMLElement>(`[data-shared-item="${focusNext}"] input`)
        : document.getElementById('shared-hide-checked')?.querySelector<HTMLElement>('input');
      target?.focus();
    };
    // The mark shows at once (optimistic): move focus before the row is gone for long.
    if (checked && hideChecked) requestAnimationFrame(moveFocus);
    void toggle(item.uid, checked).then((outcome) => {
      if (outcome.kind === 'saved') {
        announce(
          next === total
            ? `${progressText(next, total)}. Lista completa`
            : progressText(next, total),
        );
      } else if (outcome.kind === 'failed') {
        const message =
          outcome.reason === 'network'
            ? `No se pudo marcar ${name}: revisa tu conexión.`
            : `No se pudo marcar ${name}. Inténtalo de nuevo.`;
        announce(message);
        showToast({ variant: 'error', message });
      } else {
        announce('La lista cambió. Se actualizó con lo más reciente.');
      }
    });
  };

  return (
    <>
      <Heading>{list.planName}</Heading>
      <p className="mt-1 text-base text-fg-muted">{planDatesText(list.startDate, list.endDate)}</p>
      <p data-shared-owner className="mt-1 text-base text-fg">
        Lista de {list.ownerName}
      </p>
      {region}

      <div className="mt-6 flex max-w-180 flex-col gap-5">
        {list.isOwner ? <OwnerNote token={token} /> : null}
        {state.stale ? (
          <Alert variant="warning" announce="none">
            Sin conexión: puede que la lista no esté al día y las marcas necesitan internet.
          </Alert>
        ) : null}

        {total === 0 ? (
          <p className="text-base text-fg-muted">Esta lista no tiene productos que comprar.</p>
        ) : (
          <>
            <div className="flex max-w-120 flex-col gap-1.5">
              <p data-shared-progress className="text-sm text-fg-muted tabular-nums">
                {progressText(bought, total)}
              </p>
              <div aria-hidden="true" className="h-1.5 overflow-hidden rounded-full bg-neutral-200">
                <div
                  className="h-full rounded-full bg-primary transition-[width] duration-(--duration-base) motion-reduce:transition-none"
                  style={{ width: `${(bought / total) * 100}%` }}
                />
              </div>
            </div>
            <Checkbox id="shared-hide-checked" isSelected={hideChecked} onChange={setHideChecked}>
              Ocultar comprados
            </Checkbox>
            <div className="flex flex-col gap-6">
              {sections.map((section) => (
                <Section
                  key={section.key}
                  section={section}
                  hideChecked={hideChecked}
                  onToggle={onToggle}
                />
              ))}
            </div>
          </>
        )}
      </div>
    </>
  );
}

/**
 * `/compartida/?t=<token>` (USER_FLOWS §6): a shopping list someone shared
 * by link. Only the list: plan, dates, whose it is, its products by store
 * and their checkboxes. Opening it makes the user a member; marks are sent at
 * once and show who made them.
 */
export function SharedListScreen() {
  const params = useSearchParams();
  const token = params.get('t') ?? '';
  return <SharedList key={token} token={token} />;
}
