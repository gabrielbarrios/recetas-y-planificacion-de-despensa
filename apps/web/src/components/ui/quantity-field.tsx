'use client';

import { QUANTITY_ERROR_MESSAGES, QUANTITY_TEXT_MAX_LENGTH, parseQuantity } from '@despensa/shared';
import { useId, useRef, useState, type FocusEvent, type ReactNode, type Ref } from 'react';
import { cx } from './cx';
import { FieldMessage, INPUT_BASE } from './field-message';

export interface QuantityFieldProps {
  label?: string;
  /** The text as typed; it is what the recipe keeps (ARCHITECTURE D-07). */
  value: string;
  onChange: (value: string) => void;
  /** Called when focus leaves the field and its shortcuts, with the tidied text. */
  onBlur?: () => void;
  description?: ReactNode;
  errorMessage?: string;
  isDisabled?: boolean;
  id?: string;
  inputRef?: Ref<HTMLInputElement>;
  className?: string;
}

const SHORTCUTS = [
  { text: '1/4', label: 'Un cuarto' },
  { text: '1/3', label: 'Un tercio' },
  { text: '1/2', label: 'Un medio' },
  { text: '2/3', label: 'Dos tercios' },
  { text: '3/4', label: 'Tres cuartos' },
] as const;

/** Message for a quantity as typed, or null when it reads fine. */
export function quantityError(text: string): string | null {
  const parsed = parseQuantity(text);
  return parsed.ok ? null : QUANTITY_ERROR_MESSAGES[parsed.error];
}

/**
 * Adds a fraction to what is written: to the whole part ("1" → "1 1/2"), in
 * place of the fraction already there ("1 1/4" → "1 1/2"), or as the value.
 */
export function applyFractionShortcut(current: string, fraction: string): string {
  const text = current.trim().replace(/\s+/g, ' ');
  if (/^\d+$/.test(text) && Number(text) > 0) return `${text} ${fraction}`;
  const mixed = /^(\d+) \d+ ?\/ ?\d*$/.exec(text);
  if (mixed?.[1] && Number(mixed[1]) > 0) return `${mixed[1]} ${fraction}`;
  return fraction;
}

/**
 * DESIGN_SYSTEM §5.6: short text field for `2`, `1/2`, `1 1/2` or `0.5`.
 * `inputMode="text"` on purpose: numeric phone keyboards have no "/" or
 * space. While it has the focus, fraction shortcuts hang below it.
 */
export function QuantityField({
  label = 'Cantidad',
  value,
  onChange,
  onBlur,
  description,
  errorMessage,
  isDisabled,
  id,
  inputRef,
  className,
}: QuantityFieldProps) {
  const generated = useId();
  const fieldId = id ?? generated;
  const messageId = `${fieldId}-message`;
  const [hasFocus, setFocus] = useState(false);
  const input = useRef<HTMLInputElement | null>(null);

  const leave = (event: FocusEvent<HTMLDivElement>) => {
    // Moving between the input and its shortcuts is not leaving the field.
    if (event.currentTarget.contains(event.relatedTarget)) return;
    setFocus(false);
    const parsed = parseQuantity(value);
    if (parsed.ok && parsed.value.text !== value) onChange(parsed.value.text);
    onBlur?.();
  };

  return (
    <div
      className={cx('relative flex flex-col gap-1.5', className)}
      onFocus={() => setFocus(true)}
      onBlur={leave}
    >
      <label htmlFor={fieldId} className="text-sm font-medium text-fg">
        {label}
      </label>
      <input
        id={fieldId}
        ref={(node) => {
          input.current = node;
          if (typeof inputRef === 'function') inputRef(node);
          else if (inputRef) inputRef.current = node;
        }}
        type="text"
        inputMode="text"
        autoComplete="off"
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        enterKeyHint="next"
        maxLength={QUANTITY_TEXT_MAX_LENGTH}
        disabled={isDisabled}
        aria-required="true"
        aria-invalid={errorMessage ? true : undefined}
        aria-describedby={errorMessage || description ? messageId : undefined}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className={cx(INPUT_BASE, 'h-12 px-4 tabular-nums aria-invalid:px-[15px]')}
      />
      {hasFocus && !isDisabled ? (
        <div
          role="group"
          aria-label="Fracciones frecuentes"
          className="absolute top-[4.75rem] left-0 z-(--z-popover) flex w-max max-w-[calc(100vw-2rem)] flex-wrap gap-1 rounded-lg border border-line bg-surface-raised p-1 shadow-md"
        >
          {SHORTCUTS.map((shortcut) => (
            <button
              key={shortcut.text}
              type="button"
              aria-label={shortcut.label}
              // Keeps the caret (and the phone keyboard) where it is.
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                onChange(applyFractionShortcut(value, shortcut.text));
                input.current?.focus();
              }}
              className="inline-flex h-11 min-w-11 cursor-pointer items-center justify-center rounded-md border border-control bg-surface px-2 text-sm font-medium text-fg tabular-nums hover:border-control-hover hover:bg-surface-sunken active:scale-[0.97]"
            >
              {shortcut.text}
            </button>
          ))}
        </div>
      ) : null}
      <FieldMessage id={messageId} errorMessage={errorMessage} description={description} />
    </div>
  );
}
