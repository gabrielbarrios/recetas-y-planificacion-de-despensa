'use client';

import { useId, type ReactNode } from 'react';
import { cx } from './cx';
import { FieldMessage, INPUT_BASE } from './field-message';

export interface DateFieldProps {
  label: string;
  /** `YYYY-MM-DD`, or an empty string while nothing is chosen. */
  value: string;
  onChange: (value: string) => void;
  onBlur?: () => void;
  /** `YYYY-MM-DD` bounds handed to the native picker. */
  min?: string;
  max?: string;
  description?: ReactNode;
  errorMessage?: string;
  isDisabled?: boolean;
  /** id of the input, for links from an error summary. */
  id?: string;
  className?: string;
}

/**
 * DESIGN_SYSTEM §5.11: the native `<input type="date">` (decision D-11) in the
 * anatomy of a text field: label, help or error, same height and borders. The
 * browser's own calendar button is left as it is.
 */
export function DateField({
  label,
  value,
  onChange,
  onBlur,
  min,
  max,
  description,
  errorMessage,
  isDisabled,
  id,
  className,
}: DateFieldProps) {
  const generated = useId();
  const inputId = id ?? `${generated}-date`;
  const messageId = `${generated}-message`;

  return (
    <div className={cx('flex min-w-0 flex-col gap-1.5', className)}>
      <label htmlFor={inputId} className="text-sm font-medium text-fg">
        {label}
      </label>
      <input
        id={inputId}
        type="date"
        value={value}
        min={min}
        max={max}
        required
        aria-required="true"
        aria-invalid={errorMessage ? true : undefined}
        aria-describedby={errorMessage || description ? messageId : undefined}
        disabled={isDisabled}
        onChange={(event) => onChange(event.target.value)}
        onBlur={onBlur}
        className={cx(
          INPUT_BASE,
          'h-12 min-w-0 px-4 accent-primary [color-scheme:light] aria-invalid:px-[15px]',
        )}
      />
      <FieldMessage id={messageId} errorMessage={errorMessage} description={description} />
    </div>
  );
}
