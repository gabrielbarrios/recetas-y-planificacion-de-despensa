'use client';

import { Check } from 'lucide-react';
import { useId, type ReactNode } from 'react';
import { Checkbox as AriaCheckbox } from 'react-aria-components';
import { cx } from './cx';

export interface CheckboxProps {
  isSelected: boolean;
  onChange: (isSelected: boolean) => void;
  /** The label: it is the accessible name, and the whole row is the target. */
  children: ReactNode;
  /**
   * Only the box toggles (a 44 px target around it); the text still names the
   * checkbox but tapping it does nothing. For lists where a stray tap on a
   * product must not mark it as bought.
   */
  boxOnly?: boolean;
  isDisabled?: boolean;
  id?: string;
  className?: string;
}

/**
 * DESIGN_SYSTEM §5.7: a 24 px box inside a row at least 44 px tall; box and
 * label are one target (or only the box, with `boxOnly`). Checked is shown by
 * the mark, not only by color.
 */
export function Checkbox({
  isSelected,
  onChange,
  children,
  isDisabled,
  id,
  className,
  boxOnly = false,
}: CheckboxProps) {
  const labelId = useId();
  const box = (
    <span
      aria-hidden="true"
      className={cx(
        'flex size-6 shrink-0 items-center justify-center rounded-sm border-2 border-control bg-surface text-fg-on-primary',
        'transition-[background-color,border-color,transform] duration-(--duration-fast) motion-reduce:transition-none',
        'group-data-hovered:border-control-hover group-data-pressed:scale-[0.94]',
        'group-data-selected:border-primary group-data-selected:bg-primary',
        'group-data-selected:group-data-hovered:border-primary-hover group-data-selected:group-data-hovered:bg-primary-hover',
        'group-data-focus-visible:outline-2 group-data-focus-visible:outline-offset-2 group-data-focus-visible:outline-focus',
        'group-data-disabled:border-control-disabled group-data-disabled:bg-surface-sunken',
      )}
    >
      {isSelected ? <Check size={16} strokeWidth={3} /> : null}
    </span>
  );

  if (boxOnly) {
    return (
      <div
        className={cx(
          'flex min-h-11 items-start gap-0.5 py-2.5 text-base text-fg',
          isDisabled && 'text-fg-disabled',
          className,
        )}
      >
        {/* 44 px target centred on the 24 px box; the negative margins keep the box where a full-row checkbox draws it. */}
        <AriaCheckbox
          id={id}
          aria-labelledby={labelId}
          isSelected={isSelected}
          onChange={onChange}
          isDisabled={isDisabled}
          className="group -my-2.5 -ml-2.5 flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-md data-disabled:cursor-not-allowed"
        >
          {box}
        </AriaCheckbox>
        <span id={labelId} className="min-w-0 flex-1 wrap-anywhere">
          {children}
        </span>
      </div>
    );
  }

  return (
    <AriaCheckbox
      id={id}
      isSelected={isSelected}
      onChange={onChange}
      isDisabled={isDisabled}
      className={cx(
        'group flex min-h-11 cursor-pointer items-start gap-3 py-2.5 text-base text-fg',
        'data-disabled:cursor-not-allowed data-disabled:text-fg-disabled',
        className,
      )}
    >
      {box}
      <span className="min-w-0 flex-1 wrap-anywhere">{children}</span>
    </AriaCheckbox>
  );
}
