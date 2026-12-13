'use client';

import {
  PLAN_TYPE_LABELS,
  formatPlanDate,
  formatPlanLength,
  type PlanType,
} from '@despensa/shared';
import { CloudUpload, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { Badge, IconButton, cx, plural, type BadgeTone } from '@/components/ui';
import type { LocalPlan, ShoppingProgress } from '@/data';

const TYPE_TONES: Record<PlanType, BadgeTone> = {
  day: 'accent',
  week: 'info',
  custom: 'warning',
};

export interface PlanCardProps {
  plan: LocalPlan;
  /** Today's local date (`YYYY-MM-DD`). */
  today: string;
  /** Progress of its shopping list; shown once something is bought. */
  shopping?: ShoppingProgress;
  onDelete: () => void;
}

/**
 * DESIGN_SYSTEM §6.2. Two sibling controls, never nested: the link to the
 * plan, stretched over the whole card, and the delete button above it.
 */
export function PlanCard({ plan, today, shopping, onDelete }: PlanCardProps) {
  const isCurrent = plan.startDate <= today && today <= plan.endDate;
  const isPast = plan.endDate < today;
  const lastsMoreThanADay = plan.endDate !== plan.startDate;
  const assigned = plan.meals.filter((meal) => meal.recipeUid !== null).length;

  return (
    <article
      data-plan-card
      className={cx(
        'relative flex h-full flex-col rounded-lg border border-line bg-surface p-4 shadow-xs md:p-5',
        'transition-shadow duration-(--duration-fast) hover:shadow-sm motion-reduce:transition-none',
        // The link covers the card, so its focus ring is drawn around the card.
        'has-[h3_a:focus-visible]:outline-2 has-[h3_a:focus-visible]:outline-offset-2 has-[h3_a:focus-visible]:outline-focus',
        isCurrent && 'border-l-4 border-l-primary',
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-h-11 flex-wrap items-center gap-2">
          <Badge tone={TYPE_TONES[plan.planType]}>{PLAN_TYPE_LABELS[plan.planType]}</Badge>
          {isCurrent ? <Badge tone="solid">En curso</Badge> : null}
        </div>
        <IconButton
          tone="destructive"
          label={`Eliminar plan «${plan.name}»`}
          icon={<Trash2 aria-hidden="true" size={20} />}
          onPress={onDelete}
          className="relative z-10 -mt-1 -mr-2"
        />
      </div>

      <h3 className="mt-1 font-display text-xl font-medium wrap-anywhere text-fg">
        <Link
          href={`/despensa/plan/?id=${plan.uid}`}
          className="outline-none after:absolute after:inset-0 after:rounded-lg hover:underline"
        >
          {plan.name}
        </Link>
      </h3>
      <p className={cx('mt-1 text-base', isPast ? 'text-fg-muted' : 'text-fg')}>
        <time dateTime={plan.startDate}>{formatPlanDate(plan.startDate)}</time>
        {lastsMoreThanADay ? (
          <span className="text-fg-muted">
            {' '}
            al <time dateTime={plan.endDate}>{formatPlanDate(plan.endDate)}</time>
          </span>
        ) : null}
      </p>

      <div className="mt-auto pt-3">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-line pt-3">
          <p className="text-sm text-fg-muted">
            {formatPlanLength(plan.startDate, plan.endDate)} ·{' '}
            {plural(assigned, 'comida', 'comidas')}
          </p>
          {plan.syncState === 'pending' ? (
            <Badge tone="warning" icon={<CloudUpload />}>
              Pendiente de sincronizar
            </Badge>
          ) : null}
          {plan.syncState === 'conflict' ? (
            <Badge tone="warning">Cambió en otro dispositivo</Badge>
          ) : null}
        </div>
        {shopping && shopping.checked > 0 && shopping.total > 0 ? (
          <div className="mt-2 flex flex-col gap-1.5">
            <p className="text-sm text-fg-muted tabular-nums">
              {shopping.checked} de {shopping.total} comprados
            </p>
            {/* Decorative: the text above already gives the figure. */}
            <div aria-hidden="true" className="h-1 overflow-hidden rounded-full bg-neutral-200">
              <div
                className="h-full rounded-full bg-primary"
                style={{ width: `${(shopping.checked / shopping.total) * 100}%` }}
              />
            </div>
          </div>
        ) : null}
      </div>
    </article>
  );
}
