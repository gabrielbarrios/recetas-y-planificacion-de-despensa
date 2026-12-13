'use client';

import { useEffect, useRef, useState } from 'react';
import { ConfirmDialog, showToast } from '@/components/ui';
import { useShoppingProgress, useWorkspace, type LocalPlan } from '@/data';
import { PlanCard } from './plan-card';

export interface PlanListProps {
  plans: readonly LocalPlan[];
  today: string;
  /** Accessible name of the list: "Planes vigentes y próximos". */
  label: string;
}

/**
 * Cards of plans with their delete flow (USER_FLOWS §3 and §5): the
 * confirmation names the plan, and afterwards focus goes to the card that
 * took its place, or to the screen's main action when none is left.
 */
export function PlanList({ plans, today, label }: PlanListProps) {
  const { plans: repository } = useWorkspace();
  const progress = useShoppingProgress();
  // Kept after the dialog closes so its title does not change while it leaves.
  const [deleting, setDeleting] = useState<LocalPlan | null>(null);
  const [isConfirming, setConfirming] = useState(false);
  /** Position of the card just deleted: where focus should land. */
  const [focusAt, setFocusAt] = useState<{ index: number; uid: string } | null>(null);
  const list = useRef<HTMLUListElement | null>(null);

  useEffect(() => {
    if (!focusAt || isConfirming) return;
    if (plans.some((plan) => plan.uid === focusAt.uid)) return;
    // After the dialog has given focus back to a button that no longer exists.
    const timer = setTimeout(() => {
      const links = list.current?.querySelectorAll<HTMLElement>('[data-plan-card] h3 a') ?? [];
      const target =
        links[Math.min(focusAt.index, links.length - 1)] ??
        document.querySelector<HTMLElement>('[data-plans-main-action] a') ??
        document.querySelector<HTMLElement>('main h1');
      target?.focus();
      setFocusAt(null);
    }, 0);
    return () => clearTimeout(timer);
  }, [focusAt, isConfirming, plans]);

  return (
    <>
      <ul
        ref={list}
        aria-label={label}
        className="grid grid-cols-1 gap-3 sm:grid-cols-2 md:gap-4 lg:grid-cols-3"
      >
        {plans.map((plan) => (
          <li key={plan.uid}>
            <PlanCard
              plan={plan}
              today={today}
              shopping={progress?.get(plan.uid)}
              onDelete={() => {
                setDeleting(plan);
                setConfirming(true);
              }}
            />
          </li>
        ))}
      </ul>

      <ConfirmDialog
        isOpen={isConfirming}
        onOpenChange={setConfirming}
        title={`¿Eliminar el plan «${deleting?.name ?? ''}»?`}
        confirmLabel="Eliminar plan"
        confirmingLabel="Eliminando…"
        onConfirm={async () => {
          if (!deleting) return;
          const index = plans.findIndex((plan) => plan.uid === deleting.uid);
          await repository.remove(deleting.uid);
          setFocusAt({ index: Math.max(0, index), uid: deleting.uid });
          showToast({ variant: 'success', message: 'Plan eliminado' });
        }}
      >
        También se eliminará su lista de compras. Tus recetas no se tocan.
      </ConfirmDialog>
    </>
  );
}
