'use client';

import { useEffect, useId, useRef, type ComponentPropsWithRef, type ReactNode } from 'react';
import { cx } from './cx';
import { FieldMessage, INPUT_BASE } from './field-message';

type NativeProps = Pick<
  ComponentPropsWithRef<'textarea'>,
  'name' | 'value' | 'onChange' | 'onBlur' | 'placeholder' | 'maxLength' | 'disabled' | 'ref'
>;

export interface TextAreaProps extends NativeProps {
  /** Visible label; with `hideLabel` it is only read by screen readers. */
  label: string;
  hideLabel?: boolean;
  description?: ReactNode;
  errorMessage?: string;
  /** Smallest height in px: 120 by default, 88 inside the step list. */
  minHeight?: number;
  id?: string;
  className?: string;
}

const MAX_HEIGHT = 320;

/**
 * DESIGN_SYSTEM §5.3: grows with its content up to 320 px and scrolls after
 * that; no manual resize handle.
 */
export function TextArea({
  label,
  hideLabel = false,
  description,
  errorMessage,
  minHeight = 120,
  id,
  className,
  ref,
  value,
  ...props
}: TextAreaProps) {
  const generated = useId();
  const fieldId = id ?? generated;
  const messageId = `${fieldId}-message`;
  const element = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    const node = element.current;
    if (!node) return;
    node.style.height = 'auto';
    const wanted = Math.min(MAX_HEIGHT, Math.max(minHeight, node.scrollHeight + 2));
    node.style.height = `${wanted}px`;
    node.style.overflowY = node.scrollHeight + 2 > MAX_HEIGHT ? 'auto' : 'hidden';
  }, [value, minHeight]);

  return (
    <div className={cx('flex flex-col gap-1.5', className)}>
      <label htmlFor={fieldId} className={hideLabel ? 'sr-only' : 'text-sm font-medium text-fg'}>
        {label}
      </label>
      <textarea
        {...props}
        id={fieldId}
        ref={(node) => {
          element.current = node;
          if (typeof ref === 'function') ref(node);
          else if (ref) ref.current = node;
        }}
        value={value}
        rows={3}
        aria-invalid={errorMessage ? true : undefined}
        aria-describedby={errorMessage || description ? messageId : undefined}
        style={{ minHeight }}
        className={cx(
          INPUT_BASE,
          'resize-none px-4 py-3 aria-invalid:px-[15px] aria-invalid:py-[11px]',
        )}
      />
      <FieldMessage id={messageId} errorMessage={errorMessage} description={description} />
    </div>
  );
}
