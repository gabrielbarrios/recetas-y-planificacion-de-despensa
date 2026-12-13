import { CircleAlert, CircleCheck, Info, TriangleAlert } from 'lucide-react';
import type { ReactNode, Ref } from 'react';
import { cx } from './cx';

export type AlertVariant = 'info' | 'success' | 'warning' | 'error';

const STYLES: Record<AlertVariant, { box: string; icon: string; title: string }> = {
  info: { box: 'border-info bg-info-soft', icon: 'text-info', title: 'text-info-fg' },
  success: {
    box: 'border-success bg-success-soft',
    icon: 'text-success',
    title: 'text-success-fg',
  },
  warning: {
    box: 'border-warning bg-warning-soft',
    icon: 'text-warning',
    title: 'text-warning-fg',
  },
  error: { box: 'border-danger bg-danger-soft', icon: 'text-danger', title: 'text-danger-fg' },
};

const ICONS = { info: Info, success: CircleCheck, warning: TriangleAlert, error: CircleAlert };

export interface AlertProps {
  variant: AlertVariant;
  title?: string;
  children?: ReactNode;
  /** Buttons or links related to the message. */
  actions?: ReactNode;
  /**
   * `auto` (default): errors interrupt (`role="alert"`), the rest wait their
   * turn (`role="status"`). `none`: static content that was already on screen.
   */
  announce?: 'auto' | 'none';
  /** Lets the caller move focus to the alert (form error summary). */
  ref?: Ref<HTMLDivElement>;
  tabIndex?: number;
  id?: string;
  className?: string;
}

/** DESIGN_SYSTEM §5.16: persistent message inside the page flow. Icon + text, never color alone. */
export function Alert({
  variant,
  title,
  children,
  actions,
  announce = 'auto',
  ref,
  tabIndex,
  id,
  className,
}: AlertProps) {
  const styles = STYLES[variant];
  const Icon = ICONS[variant];
  const role = announce === 'none' ? undefined : variant === 'error' ? 'alert' : 'status';

  return (
    <div
      ref={ref}
      id={id}
      role={role}
      tabIndex={tabIndex}
      className={cx(
        'flex gap-3 rounded-md border px-4 py-3 text-sm text-fg',
        styles.box,
        className,
      )}
    >
      <Icon aria-hidden="true" size={20} className={cx('mt-px shrink-0', styles.icon)} />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        {title ? <p className={cx('font-semibold', styles.title)}>{title}</p> : null}
        {children ? <div>{children}</div> : null}
        {actions ? <div className="mt-1 flex flex-wrap gap-2">{actions}</div> : null}
      </div>
    </div>
  );
}
