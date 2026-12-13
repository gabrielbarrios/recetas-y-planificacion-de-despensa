import type { ReactNode } from 'react';
import { cx } from './cx';

/** Color pairs verified in DESIGN_SYSTEM §2.3 / §5.20. */
export type BadgeTone = 'brand' | 'neutral' | 'accent' | 'info' | 'warning' | 'solid';

const TONES: Record<BadgeTone, string> = {
  brand: 'bg-primary-soft text-primary-active', // Pública
  neutral: 'bg-surface-sunken text-neutral-700', // Privada
  accent: 'bg-accent-soft text-accent-800', // Plan: Día
  info: 'bg-info-soft text-info-800', // Plan: Semana
  warning: 'bg-warning-soft text-warning-fg', // Plan: Personalizado, pendiente de sincronizar
  solid: 'bg-primary text-white', // En curso
};

export interface BadgeProps {
  tone?: BadgeTone;
  /** Decorative 14 px icon. The text always carries the meaning. */
  icon?: ReactNode;
  children: ReactNode;
  className?: string;
}

/** DESIGN_SYSTEM §5.20: non-interactive label. Always has text; color only reinforces. */
export function Badge({ tone = 'neutral', icon, children, className }: BadgeProps) {
  return (
    <span
      className={cx(
        'inline-flex min-h-6 items-center gap-1 rounded-full px-2 text-xs font-semibold whitespace-nowrap',
        TONES[tone],
        className,
      )}
    >
      {icon ? (
        <span aria-hidden="true" className="inline-flex shrink-0 [&>svg]:size-3.5">
          {icon}
        </span>
      ) : null}
      {children}
    </span>
  );
}
