'use client';

import {
  PLAN_TYPE_LABELS,
  formatPlanLength,
  formatPlanRange,
  localDateKey,
  type PlanType,
} from '@despensa/shared';
import { CloudUpload, SearchX, Trash2 } from 'lucide-react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useMemo, useState } from 'react';
import {
  Alert,
  Badge,
  Button,
  ButtonLink,
  ConfirmDialog,
  EmptyState,
  Skeleton,
  SkeletonGroup,
  SkeletonText,
  Tabs,
  showToast,
  type BadgeTone,
} from '@/components/ui';
import {
  useMealTypes,
  usePlan,
  usePlanRecipes,
  useSyncProblems,
  useWorkspace,
  type LibraryRecipe,
  type LocalPlan,
} from '@/data';
import { PageHeader } from '../shell/page-header';
import { ShoppingListPanel } from '../shopping/shopping-list-panel';
import { PlanGrid } from './plan-grid';
import { capitalize, describeFilters, listText, mealTypeName } from './plan-text';

const BACK = { href: '/despensa/', label: 'Despensa' };

type PlanTab = 'plan' | 'compras';

const TYPE_TONES: Record<PlanType, BadgeTone> = {
  day: 'accent',
  week: 'info',
  custom: 'warning',
};

function PlanNotFound() {
  return (
    <>
      <PageHeader title="Plan no disponible" back={BACK} />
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

function PlanLoading() {
  return (
    <>
      <PageHeader title="Plan" back={BACK} />
      <SkeletonGroup label="Cargando plan…" className="mt-6 flex flex-col gap-6">
        <SkeletonText className="max-w-120" />
        <Skeleton className="h-64 w-full rounded-lg" />
      </SkeletonGroup>
    </>
  );
}

interface PlanDetailProps {
  plan: LocalPlan;
  recipes: readonly LibraryRecipe[];
  mealTypeNames: ReadonlyMap<string, string>;
  /** The plan is about to be deleted: keep showing it until the screen changes. */
  onLeaving: (leaving: boolean) => void;
}

function PlanDetail({ plan, recipes, mealTypeNames, onLeaving }: PlanDetailProps) {
  const { plans, sync } = useWorkspace();
  const router = useRouter();
  const problems = useSyncProblems();
  // The open tab lives in the URL: the back button returns to the other one.
  const tab: PlanTab = useSearchParams().get('tab') === 'compras' ? 'compras' : 'plan';
  const [isDeleting, setDeleting] = useState(false);
  const [isDiscarding, setDiscarding] = useState(false);
  const today = localDateKey(new Date());

  const isCurrent = plan.startDate <= today && today <= plan.endDate;
  const filters = describeFilters(plan.filters);
  const problem = problems?.find((item) => item.entity === 'pantry-plan' && item.uid === plan.uid);
  const available = useMemo(() => new Set(recipes.map((recipe) => recipe.uid)), [recipes]);
  const gone = plan.meals.filter(
    (meal) => meal.recipeUid !== null && !available.has(meal.recipeUid),
  ).length;

  return (
    <>
      <PageHeader title={plan.name} back={BACK} />

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Badge tone={TYPE_TONES[plan.planType]}>{PLAN_TYPE_LABELS[plan.planType]}</Badge>
        {isCurrent ? <Badge tone="solid">En curso</Badge> : null}
        {plan.syncState === 'pending' && !problem ? (
          <Badge tone="warning" icon={<CloudUpload />}>
            Pendiente de sincronizar
          </Badge>
        ) : null}
      </div>

      <div className="mt-6 flex flex-col gap-6">
        {problem ? (
          <Alert
            variant="warning"
            announce="none"
            title={
              problem.status === 'conflict'
                ? 'Este plan cambió en otro dispositivo'
                : 'No pudimos enviar este plan'
            }
            actions={
              problem.status === 'conflict' ? (
                <ButtonLink href="/cuenta/conflictos/" variant="secondary" size="sm">
                  Revisar conflicto
                </ButtonLink>
              ) : (
                <Button variant="secondary" size="sm" onPress={() => setDiscarding(true)}>
                  Descartar mis cambios
                </Button>
              )
            }
          >
            {problem.status === 'conflict'
              ? 'Tu versión sigue guardada en este dispositivo y no se ha sobrescrito nada. Compara las dos versiones y elige cuál conservar.'
              : problem.code === 'REFERENCE_NOT_FOUND'
                ? 'Usa recetas que ya no están disponibles. Cambia esos espacios o déjalos vacíos y se enviará de nuevo. Tu versión sigue guardada en este dispositivo.'
                : `${problem.message ? `${problem.message} ` : ''}Tu versión sigue guardada en este dispositivo.`}
          </Alert>
        ) : null}

        <Tabs<PlanTab>
          label="Secciones del plan"
          selectedKey={tab}
          onSelectionChange={(key) => {
            if (key === tab) return;
            const query = new URLSearchParams({ id: plan.uid });
            if (key === 'compras') query.set('tab', 'compras');
            router.push(`/despensa/plan/?${query.toString()}`);
          }}
          items={[
            {
              key: 'plan',
              label: 'Plan',
              content: (
                <div className="flex flex-col gap-6">
                  <section aria-labelledby="plan-summary-title" className="max-w-180">
                    <h2 id="plan-summary-title" className="text-xl text-fg">
                      Fechas y configuración
                    </h2>
                    <dl className="mt-3 grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-[auto_1fr]">
                      <dt className="text-sm font-medium text-fg-muted">Fechas</dt>
                      <dd className="text-base text-fg">
                        {capitalize(formatPlanRange(plan.startDate, plan.endDate))} ·{' '}
                        {formatPlanLength(plan.startDate, plan.endDate)}
                      </dd>
                      <dt className="text-sm font-medium text-fg-muted">Tipo de plan</dt>
                      <dd className="text-base text-fg">{PLAN_TYPE_LABELS[plan.planType]}</dd>
                      <dt className="text-sm font-medium text-fg-muted">Tipos de comida</dt>
                      <dd className="text-base text-fg">
                        {listText(plan.mealTypes.map((key) => mealTypeName(mealTypeNames, key)))}
                      </dd>
                      <dt className="text-sm font-medium text-fg-muted">Filtros</dt>
                      <dd className="text-base text-fg">
                        {filters.length === 0 ? (
                          'Sin filtros'
                        ) : (
                          <ul className="flex flex-col gap-0.5">
                            {filters.map((line) => (
                              <li key={line}>{line}</li>
                            ))}
                          </ul>
                        )}
                      </dd>
                    </dl>
                  </section>

                  <section aria-labelledby="plan-meals-title" className="flex flex-col gap-3">
                    <h2 id="plan-meals-title" className="text-xl text-fg">
                      Recetas del plan
                    </h2>
                    <p className="max-w-[65ch] text-sm text-fg-muted">
                      Toca una receta para verla. Para cambiar la de un espacio, búscala por nombre
                      o genera otra al azar. También puedes agregar o quitar comidas de un día. Cada
                      cambio se guarda al momento y actualiza la lista de compras.
                    </p>
                    {gone > 0 ? (
                      <Alert variant="info" announce="none">
                        {gone === 1
                          ? 'Una receta de este plan ya no está disponible. Se conserva su nombre.'
                          : `${gone} recetas de este plan ya no están disponibles. Se conservan sus nombres.`}
                      </Alert>
                    ) : null}
                    <PlanGrid
                      startDate={plan.startDate}
                      endDate={plan.endDate}
                      mealTypes={plan.mealTypes}
                      mealTypeNames={mealTypeNames}
                      meals={plan.meals}
                      recipes={recipes}
                      filters={plan.filters}
                      today={today}
                      onChange={async (slot, recipeUid) => {
                        await plans.setMeal(plan.uid, slot, recipeUid);
                      }}
                      onAdd={async (slot, recipeUid) => {
                        await plans.addMeal(plan.uid, slot, recipeUid);
                      }}
                      onRemove={async (slot) => {
                        await plans.removeMeal(plan.uid, slot);
                      }}
                    />
                  </section>

                  <div>
                    <Button
                      variant="destructive-outline"
                      icon={<Trash2 aria-hidden="true" size={20} />}
                      onPress={() => setDeleting(true)}
                      className="w-full sm:w-auto"
                    >
                      Eliminar plan
                    </Button>
                  </div>
                </div>
              ),
            },
            {
              key: 'compras',
              label: 'Compras',
              content: <ShoppingListPanel plan={plan} mealTypeNames={mealTypeNames} />,
            },
          ]}
        />
      </div>

      <ConfirmDialog
        isOpen={isDeleting}
        onOpenChange={setDeleting}
        title={`¿Eliminar el plan «${plan.name}»?`}
        confirmLabel="Eliminar plan"
        confirmingLabel="Eliminando…"
        onConfirm={async () => {
          onLeaving(true);
          try {
            await plans.remove(plan.uid);
          } catch (error) {
            onLeaving(false);
            throw error;
          }
          showToast({ variant: 'success', message: 'Plan eliminado' });
          router.replace('/despensa/');
        }}
      >
        También se eliminará su lista de compras. Tus recetas no se tocan.
      </ConfirmDialog>

      <ConfirmDialog
        isOpen={isDiscarding}
        onOpenChange={setDiscarding}
        title="¿Descartar tus cambios a este plan?"
        confirmLabel="Descartar cambios"
        confirmingLabel="Descartando…"
        onConfirm={async () => {
          if (!problem) return;
          // A plan that never reached the account disappears with its change.
          if (plan.version === 0) onLeaving(true);
          try {
            await sync.discard(problem.opId);
          } catch (error) {
            onLeaving(false);
            throw error;
          }
          showToast({ variant: 'success', message: 'Cambio descartado' });
          if (plan.version === 0) router.replace('/despensa/');
        }}
      >
        {plan.version === 0
          ? 'Este plan nunca llegó a tu cuenta: se borrará de este dispositivo.'
          : 'Este dispositivo volverá a la versión guardada en tu cuenta.'}
      </ConfirmDialog>
    </>
  );
}

/**
 * /despensa/plan/?id=<uid> (USER_FLOWS §5, "Detalle del plan"; TASKS 4.8):
 * dates, the configuration it was generated with and its recipes. A slot can
 * get another recipe with the same two actions as the review; each change is
 * a new version of the plan, saved on the device and queued, and it
 * regenerates the shopping list. The list is the second tab, "Compras"
 * (`&tab=compras`, TASKS 5.6).
 */
export function PlanDetailScreen() {
  const uid = useSearchParams().get('id');
  const lookup = usePlan(uid);
  const recipes = usePlanRecipes();
  const mealTypes = useMealTypes();
  const [leaving, setLeaving] = useState<LocalPlan | null>(null);
  const names = useMemo(
    () => new Map(mealTypes?.map((item) => [item.key, item.name])),
    [mealTypes],
  );

  const shown =
    lookup.status === 'found' ? lookup.plan : leaving && leaving.uid === uid ? leaving : null;
  if (shown && recipes && mealTypes) {
    return (
      <PlanDetail
        plan={shown}
        recipes={recipes}
        mealTypeNames={names}
        onLeaving={(value) => setLeaving(value ? shown : null)}
      />
    );
  }
  if (lookup.status === 'missing') return <PlanNotFound />;
  return <PlanLoading />;
}
