import type { ReactNode } from 'react';
import { cx } from './cx';

export interface EmptyStateProps {
  /** 32 px Lucide icon. */
  icon: ReactNode;
  title: string;
  /** One sentence that says what can be done next. */
  children: ReactNode;
  /** One primary action and, at most, one secondary link. */
  action?: ReactNode;
  className?: string;
}

/** DESIGN_SYSTEM §5.18: what lives here + what you can do + one action. */
export function EmptyState({ icon, title, children, action, className }: EmptyStateProps) {
  return (
    <div className={cx('mx-auto my-12 flex max-w-90 flex-col items-center text-center', className)}>
      <span
        aria-hidden="true"
        className="flex size-18 items-center justify-center rounded-full bg-accent-soft text-accent [&>svg]:size-8"
      >
        {icon}
      </span>
      <h2 className="mt-5 text-xl text-fg">{title}</h2>
      <p className="mt-2 text-base text-fg-muted">{children}</p>
      {action ? <div className="mt-6 flex flex-col items-center gap-3">{action}</div> : null}
    </div>
  );
}
