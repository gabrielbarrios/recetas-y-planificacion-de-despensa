'use client';

import { localDateKey } from '@despensa/shared';
import { CalendarPlus, CookingPot, Plus, ShoppingBasket } from 'lucide-react';
import { useMemo, type ReactNode } from 'react';
import { Alert, ButtonLink, EmptyState, Skeleton, SkeletonGroup, plural } from '@/components/ui';
import { usePlanDraft, usePlanRecipes, usePlans, type LocalPlan } from '@/data';
import { SharedWithYou } from '../shared-list/shared-with-you';
import { PageHeader } from '../shell/page-header';
import { PlanList } from './plan-list';

const GRID = 'grid grid-cols-1 gap-3 sm:grid-cols-2 md:gap-4 lg:grid-cols-3';

/**
 * Placeholder while the local data loads. The header is rendered by each
 * screen, always as its first child, so the h1 keeps its DOM node (and the
 * focus it received after navigation) when the data arrives.
 */
function PlansSkeleton() {
  return (
    <SkeletonGroup label="Cargando planes…" className={`mt-6 ${GRID}`}>
      {Array.from({ length: 3 }, (_, index) => (
        <Skeleton key={index} className="h-40 w-full rounded-lg" />
      ))}
    </SkeletonGroup>
  );
}

/** Without recipes there is nothing to plan with: the invitation is to add one first. */
function NoRecipes({ icon, title }: { icon: ReactNode; title: string }) {
  return (
    <EmptyState
      icon={icon}
      title={title}
      action={
        <>
          <span data-plans-main-action>
            <ButtonLink href="/recetas/nueva/" icon={<Plus aria-hidden="true" size={20} />}>
              Crear mi primera receta
            </ButtonLink>
          </span>
          <ButtonLink href="/buscar/" variant="link">
            Buscar recetas
          </ButtonLink>
        </>
      }
    >
      Los planes se arman con tus recetas. Agrega una para empezar.
    </EmptyState>
  );
}

/**
 * Home (USER_FLOWS §3, decision Q-07): the plans that are running or still
 * to come (end date today or later, by the device's calendar), the nearest
 * first.
 */
export function HomeScreen() {
  const plans = usePlans();
  const recipes = usePlanRecipes();
  const today = localDateKey(new Date());
  const upcoming = useMemo(
    () =>
      plans
        ?.filter((plan) => plan.endDate >= today)
        .sort(
          (a, b) => a.startDate.localeCompare(b.startDate) || a.endDate.localeCompare(b.endDate),
        ),
    [plans, today],
  );

  if (plans === undefined || upcoming === undefined || recipes === undefined) {
    return (
      <>
        <PageHeader title="Home" />
        <PlansSkeleton />
      </>
    );
  }

  if (upcoming.length === 0) {
    const hasPast = plans.length > 0;
    return (
      <>
        <PageHeader title="Home" />
        {recipes.length === 0 && !hasPast ? (
          <NoRecipes icon={<CookingPot aria-hidden="true" />} title="Todavía no tienes planes" />
        ) : (
          <EmptyState
            icon={<CalendarPlus aria-hidden="true" />}
            title={hasPast ? 'No tienes planes vigentes' : 'Todavía no tienes planes'}
            action={
              <>
                <span data-plans-main-action>
                  <ButtonLink href="/despensa/nuevo/" icon={<Plus aria-hidden="true" size={20} />}>
                    {hasPast ? 'Crear plan' : 'Crear mi primer plan'}
                  </ButtonLink>
                </span>
                {hasPast ? (
                  <ButtonLink href="/despensa/" variant="link">
                    Ver planes anteriores
                  </ButtonLink>
                ) : null}
              </>
            }
          >
            {hasPast
              ? 'Tus planes anteriores siguen en Despensa. Arma uno nuevo cuando quieras.'
              : 'Arma tu primer plan y deja que Despensa elija qué cocinar.'}
          </EmptyState>
        )}
      </>
    );
  }

  return (
    <>
      <PageHeader title="Home">Tus planes vigentes y los que vienen.</PageHeader>
      <div className="mt-5 flex flex-col gap-4">
        <h2 className="text-xl text-fg">Planes vigentes y próximos</h2>
        <PlanList plans={upcoming} today={today} label="Planes vigentes y próximos" />
      </div>
    </>
  );
}

function sortByStart(plans: readonly LocalPlan[]): LocalPlan[] {
  // Newest first: past plans pile up at the end instead of pushing the current ones down.
  return plans
    .slice()
    .sort((a, b) => b.startDate.localeCompare(a.startDate) || b.endDate.localeCompare(a.endDate));
}

/**
 * Despensa (USER_FLOWS §5, decision Q-07): every saved plan, past ones
 * included, by start date, the way into "Nuevo plan", and the lists other
 * people shared with the user.
 */
export function PantryScreen() {
  const plans = usePlans();
  const recipes = usePlanRecipes();
  const draft = usePlanDraft();
  const today = localDateKey(new Date());
  const ordered = useMemo(() => (plans ? sortByStart(plans) : undefined), [plans]);

  if (ordered === undefined || recipes === undefined || draft === undefined) {
    return (
      <>
        <PageHeader title="Despensa" />
        <PlansSkeleton />
      </>
    );
  }

  const draftNotice = draft ? (
    <Alert
      variant="info"
      announce="none"
      title="Tienes un plan sin terminar"
      actions={
        <ButtonLink href="/despensa/nuevo/" variant="secondary" size="sm">
          Continuar plan
        </ButtonLink>
      }
    >
      «{draft.config.name}» se quedó guardado en este dispositivo.
    </Alert>
  ) : null;

  if (ordered.length === 0) {
    return (
      <>
        <PageHeader title="Despensa" />
        {draftNotice ? <div className="mt-4">{draftNotice}</div> : null}
        {recipes.length === 0 ? (
          <NoRecipes
            icon={<ShoppingBasket aria-hidden="true" />}
            title="Aquí vivirán tus planes y sus listas de compras"
          />
        ) : (
          <EmptyState
            icon={<ShoppingBasket aria-hidden="true" />}
            title="Aquí vivirán tus planes y sus listas de compras"
            action={
              <span data-plans-main-action>
                <ButtonLink href="/despensa/nuevo/" icon={<Plus aria-hidden="true" size={20} />}>
                  Crear plan
                </ButtonLink>
              </span>
            }
          >
            Crea un plan para generar tu lista del súper.
          </EmptyState>
        )}
        <div className="mt-6">
          <SharedWithYou />
        </div>
      </>
    );
  }

  return (
    <>
      <PageHeader title="Despensa" />
      <div className="mt-4 flex flex-col gap-5">
        <div>
          <span data-plans-main-action>
            <ButtonLink href="/despensa/nuevo/" icon={<Plus aria-hidden="true" size={20} />}>
              Nuevo plan
            </ButtonLink>
          </span>
        </div>
        {draftNotice}
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <h2 className="text-xl text-fg">Todos tus planes</h2>
          <p className="text-sm text-fg-muted tabular-nums">
            {plural(ordered.length, 'plan', 'planes')}
          </p>
        </div>
        <PlanList plans={ordered} today={today} label="Todos tus planes" />
        <SharedWithYou />
      </div>
    </>
  );
}
