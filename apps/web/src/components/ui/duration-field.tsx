'use client';

import { useId, useState, type FocusEvent, type ReactNode } from 'react';
import { cx } from './cx';
import { FieldMessage, INPUT_BASE } from './field-message';

export interface DurationFieldProps {
  legend?: string;
  /** Total minutes; null when nothing is written. */
  value: number | null;
  onChange: (minutes: number | null) => void;
  onBlur?: () => void;
  isOptional?: boolean;
  description?: ReactNode;
  errorMessage?: string;
  isDisabled?: boolean;
  /** id of the hours input, for links from an error summary. */
  id?: string;
  className?: string;
}

const SHORTCUTS = [
  { minutes: 15, label: '15 min' },
  { minutes: 30, label: '30 min' },
  { minutes: 45, label: '45 min' },
  { minutes: 60, label: '1 h' },
] as const;

interface Parts {
  hours: string;
  minutes: string;
}

function toParts(total: number | null): Parts {
  if (total === null) return { hours: '', minutes: '' };
  const hours = Math.floor(total / 60);
  return { hours: hours > 0 ? String(hours) : '', minutes: String(total % 60) };
}

function toMinutes(parts: Parts): number | null {
  if (parts.hours === '' && parts.minutes === '') return null;
  return Number(parts.hours || 0) * 60 + Number(parts.minutes || 0);
}

const digits = (text: string, max: number) => text.replace(/\D/g, '').slice(0, max);

/**
 * DESIGN_SYSTEM §5.10: a duration as hours + minutes (not `type="time"`,
 * which is a time of day). Writing 90 minutes becomes 1 h 30 min on leaving.
 */
export function DurationField({
  legend = 'Duración',
  value,
  onChange,
  onBlur,
  isOptional = false,
  description,
  errorMessage,
  isDisabled,
  id,
  className,
}: DurationFieldProps) {
  const generated = useId();
  const hoursId = id ?? `${generated}-hours`;
  const minutesId = `${generated}-minutes`;
  const messageId = `${generated}-message`;
  // What is being typed; follows `value` whenever the two stop agreeing
  // (a shortcut, a reset of the form).
  const [parts, setParts] = useState<Parts>(() => toParts(value));
  const [synced, setSynced] = useState(value);
  if (synced !== value) {
    setSynced(value);
    if (toMinutes(parts) !== value) setParts(toParts(value));
  }

  const update = (next: Parts) => {
    setParts(next);
    const total = toMinutes(next);
    setSynced(total);
    onChange(total);
  };

  const leave = (event: FocusEvent<HTMLFieldSetElement>) => {
    if (event.currentTarget.contains(event.relatedTarget)) return;
    setParts(toParts(value)); // 90 min → 1 h 30 min
    onBlur?.();
  };

  const field = 'relative w-22';
  const input = cx(
    INPUT_BASE,
    'h-12 pr-11 pl-3 tabular-nums aria-invalid:pr-[43px] aria-invalid:pl-[11px]',
  );
  const suffix = 'pointer-events-none absolute right-3 bottom-3 text-base text-fg-muted';

  return (
    <fieldset
      className={cx('flex min-w-0 flex-col gap-1.5', className)}
      aria-describedby={errorMessage || description ? messageId : undefined}
      disabled={isDisabled}
      onBlur={leave}
    >
      <legend className="mb-1.5 text-sm font-medium text-fg">
        {legend}
        {isOptional ? <span className="font-normal text-fg-muted"> (opcional)</span> : null}
      </legend>
      <div className="flex flex-wrap items-end gap-3">
        <div className={field}>
          <label htmlFor={hoursId} className="mb-1 block text-sm text-fg-muted">
            Horas
          </label>
          <input
            id={hoursId}
            type="text"
            inputMode="numeric"
            autoComplete="off"
            placeholder="0"
            aria-invalid={errorMessage ? true : undefined}
            value={parts.hours}
            onChange={(event) => update({ ...parts, hours: digits(event.target.value, 2) })}
            className={input}
          />
          <span aria-hidden="true" className={suffix}>
            h
          </span>
        </div>
        <div className={field}>
          <label htmlFor={minutesId} className="mb-1 block text-sm text-fg-muted">
            Minutos
          </label>
          <input
            id={minutesId}
            type="text"
            inputMode="numeric"
            autoComplete="off"
            placeholder="0"
            aria-invalid={errorMessage ? true : undefined}
            value={parts.minutes}
            onChange={(event) => update({ ...parts, minutes: digits(event.target.value, 3) })}
            className={input}
          />
          <span aria-hidden="true" className={suffix}>
            min
          </span>
        </div>
        <div role="group" aria-label="Duraciones frecuentes" className="flex flex-wrap gap-1.5">
          {SHORTCUTS.map((shortcut) => (
            <button
              key={shortcut.minutes}
              type="button"
              aria-pressed={value === shortcut.minutes}
              onClick={() => update(toParts(shortcut.minutes))}
              className={cx(
                'inline-flex h-11 cursor-pointer items-center rounded-full border border-control bg-surface px-3 text-sm font-medium text-fg',
                'hover:border-control-hover hover:bg-surface-sunken active:scale-[0.97]',
                'aria-pressed:border-2 aria-pressed:border-primary aria-pressed:bg-primary-soft aria-pressed:px-[11px] aria-pressed:font-semibold aria-pressed:text-primary-active',
                'disabled:cursor-not-allowed disabled:border-control-disabled disabled:text-fg-disabled',
              )}
            >
              {shortcut.label}
            </button>
          ))}
        </div>
      </div>
      <FieldMessage id={messageId} errorMessage={errorMessage} description={description} />
    </fieldset>
  );
}
