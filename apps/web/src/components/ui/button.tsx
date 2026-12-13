'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import { Button as AriaButton, type ButtonProps as AriaButtonProps } from 'react-aria-components';
import { cx } from './cx';
import { Spinner } from './spinner';

export type ButtonVariant =
  'primary' | 'secondary' | 'ghost' | 'destructive' | 'destructive-outline' | 'link';
export type ButtonSize = 'sm' | 'md' | 'lg';

const BASE =
  'inline-flex items-center justify-center gap-2 rounded-md font-semibold select-none ' +
  'transition-[background-color,border-color,color,transform] duration-(--duration-fast) ' +
  'cursor-pointer data-disabled:cursor-not-allowed data-pending:cursor-progress';

const SIZES: Record<ButtonSize, string> = {
  sm: 'min-h-9 min-w-22 px-3 text-sm',
  md: 'min-h-11 min-w-22 px-4 text-base',
  lg: 'min-h-13 min-w-22 px-6 text-base',
};

// State styles target React Aria's data attributes, not :hover/:active, so
// hover never sticks on touch screens (DESIGN_SYSTEM §4, notes).
const VARIANTS: Record<ButtonVariant, string> = {
  primary:
    'bg-primary text-fg-on-primary data-hovered:bg-primary-hover data-pressed:bg-primary-active ' +
    'data-pressed:scale-[0.98] data-disabled:bg-neutral-200 data-disabled:text-fg-disabled',
  secondary:
    'border border-control bg-surface text-fg data-hovered:border-control-hover data-hovered:bg-surface-sunken ' +
    'data-pressed:bg-neutral-200 data-disabled:border-control-disabled data-disabled:bg-surface-sunken ' +
    'data-disabled:text-fg-disabled',
  ghost:
    'bg-transparent text-primary-hover data-hovered:bg-primary-soft data-pressed:bg-primary-soft-strong ' +
    'data-pressed:text-primary-active data-disabled:text-fg-disabled',
  destructive:
    'bg-danger text-fg-on-danger data-hovered:bg-danger-hover data-pressed:bg-danger-active ' +
    'data-pressed:scale-[0.98] data-disabled:bg-neutral-200 data-disabled:text-fg-disabled',
  'destructive-outline':
    'border border-danger bg-surface text-danger data-hovered:bg-danger-soft data-hovered:text-danger-fg ' +
    'data-pressed:bg-danger-100 data-pressed:text-danger-800 data-disabled:border-control-disabled ' +
    'data-disabled:bg-surface-sunken data-disabled:text-fg-disabled',
  link:
    'min-h-6 min-w-0 rounded-sm px-0 font-medium text-link underline decoration-1 underline-offset-[3px] ' +
    'data-hovered:decoration-2 data-pressed:text-primary-active data-disabled:text-fg-disabled ' +
    'data-disabled:no-underline',
};

export interface ButtonStyleOptions {
  variant?: ButtonVariant;
  size?: ButtonSize;
  fullWidth?: boolean;
  className?: string;
}

/** Class list of a button; also used by links that look like buttons. */
export function buttonStyles({
  variant = 'primary',
  size = 'md',
  fullWidth,
  className,
}: ButtonStyleOptions = {}) {
  return cx(
    BASE,
    variant !== 'link' && SIZES[size],
    VARIANTS[variant],
    fullWidth && 'w-full',
    className,
  );
}

export interface ButtonProps extends Omit<AriaButtonProps, 'children' | 'className' | 'isPending'> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  fullWidth?: boolean;
  /** Decorative icon shown before the text (20 px, 16 px in `sm`). */
  icon?: ReactNode;
  /**
   * The action is in progress: the button stays focusable, ignores presses,
   * shows a spinner and announces `loadingLabel` ("Guardando…").
   */
  isLoading?: boolean;
  loadingLabel?: string;
  className?: string;
  children: ReactNode;
}

/** DESIGN_SYSTEM §5.1. One primary button per view or dialog. */
export function Button({
  variant = 'primary',
  size = 'md',
  fullWidth,
  icon,
  isLoading = false,
  loadingLabel,
  className,
  children,
  ...props
}: ButtonProps) {
  return (
    <AriaButton
      {...props}
      isPending={isLoading}
      className={buttonStyles({ variant, size, fullWidth, className })}
    >
      {isLoading ? <Spinner size={size === 'sm' ? 16 : 20} /> : icon}
      <span>{isLoading && loadingLabel ? loadingLabel : children}</span>
    </AriaButton>
  );
}

export interface IconButtonProps extends Omit<
  AriaButtonProps,
  'children' | 'className' | 'aria-label'
> {
  /** Specific accessible name: "Eliminar paso 3", not just "Eliminar". */
  label: string;
  icon: ReactNode;
  tone?: 'neutral' | 'destructive';
  /** 44 px by default; 36 px only in dense desktop tables. */
  size?: 'md' | 'sm';
  className?: string;
}

/** Icon-only button. The visible glyph is decorative; `label` names the action. */
export function IconButton({
  label,
  icon,
  tone = 'neutral',
  size = 'md',
  className,
  ...props
}: IconButtonProps) {
  return (
    <AriaButton
      {...props}
      aria-label={label}
      className={cx(
        'inline-flex shrink-0 cursor-pointer items-center justify-center rounded-md text-fg-muted',
        'transition-colors duration-(--duration-fast) data-disabled:cursor-not-allowed',
        'data-disabled:text-control-disabled',
        size === 'md' ? 'size-11' : 'size-9',
        tone === 'neutral'
          ? 'data-hovered:bg-surface-sunken data-hovered:text-fg data-pressed:bg-neutral-200'
          : 'data-hovered:bg-danger-soft data-hovered:text-danger-fg data-pressed:bg-danger-100',
        className,
      )}
    >
      {icon}
    </AriaButton>
  );
}

// Links are not React Aria buttons, so they have no data-hovered/data-pressed:
// Tailwind's `hover:` (only applied on devices that can hover) covers them.
const LINK_STATES: Record<ButtonVariant, string> = {
  primary: 'hover:bg-primary-hover active:bg-primary-active',
  secondary: 'hover:border-control-hover hover:bg-surface-sunken active:bg-neutral-200',
  ghost: 'hover:bg-primary-soft active:bg-primary-soft-strong active:text-primary-active',
  destructive: 'hover:bg-danger-hover active:bg-danger-active',
  'destructive-outline': 'hover:bg-danger-soft hover:text-danger-fg active:bg-danger-100',
  link: 'hover:decoration-2 active:text-primary-active',
};

export interface ButtonLinkProps extends ButtonStyleOptions {
  href: string;
  icon?: ReactNode;
  children: ReactNode;
  /** Runs before navigating (e.g. to close the popover the link lives in). */
  onClick?: () => void;
}

/** Navigation that looks like a button. Use `Button` for actions. */
export function ButtonLink({
  href,
  icon,
  children,
  variant = 'primary',
  className,
  onClick,
  ...style
}: ButtonLinkProps) {
  return (
    <Link
      href={href}
      onClick={onClick}
      className={buttonStyles({
        ...style,
        variant,
        className: cx(LINK_STATES[variant], className),
      })}
    >
      {icon}
      <span>{children}</span>
    </Link>
  );
}
