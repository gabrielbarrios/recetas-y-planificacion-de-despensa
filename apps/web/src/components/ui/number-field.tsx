'use client';

import { Minus, Plus, TriangleAlert } from 'lucide-react';
import type { ReactNode } from 'react';
import {
  Button as AriaButton,
  FieldError,
  Group,
  Input,
  Label,
  NumberField as AriaNumberField,
  Text,
} from 'react-aria-components';
import { cx } from './cx';

export interface NumberFieldProps {
  label: string;
  /** null while the field is empty. */
  value: number | null;
  onChange: (value: number | null) => void;
  onBlur?: () => void;
  minValue?: number;
  maxValue?: number;
  /** Names for the − and + buttons: "Quitar una ración", "Agregar una ración". */
  decrementLabel?: string;
  incrementLabel?: string;
  description?: ReactNode;
  errorMessage?: string;
  isOptional?: boolean;
  isDisabled?: boolean;
  /** Hides the − and + buttons (compact fields inside filters). */
  hideStepper?: boolean;
  placeholder?: string;
  id?: string;
  className?: string;
}

const STEP =
  'inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-md text-fg-muted ' +
  'data-hovered:bg-surface-sunken data-hovered:text-fg data-pressed:bg-neutral-200 ' +
  'data-disabled:cursor-not-allowed data-disabled:text-control-disabled';

/** Whole number with − and + buttons (raciones). Arrow keys step, typing is free. */
export function NumberField({
  label,
  value,
  onChange,
  onBlur,
  minValue,
  maxValue,
  decrementLabel = 'Disminuir',
  incrementLabel = 'Aumentar',
  description,
  errorMessage,
  isOptional = false,
  isDisabled,
  hideStepper = false,
  placeholder,
  id,
  className,
}: NumberFieldProps) {
  return (
    <AriaNumberField
      value={value ?? Number.NaN}
      onChange={(next) => onChange(Number.isNaN(next) ? null : next)}
      onBlur={onBlur}
      minValue={minValue}
      maxValue={maxValue}
      step={1}
      decrementAriaLabel={decrementLabel}
      incrementAriaLabel={incrementLabel}
      formatOptions={{ maximumFractionDigits: 0, useGrouping: false }}
      isInvalid={Boolean(errorMessage)}
      isRequired={!isOptional}
      isDisabled={isDisabled}
      validationBehavior="aria"
      className={cx('group flex flex-col gap-1.5', className)}
    >
      <Label className="text-sm font-medium text-fg">
        {label}
        {isOptional ? <span className="font-normal text-fg-muted"> (opcional)</span> : null}
      </Label>
      <Group
        className={cx(
          'flex h-12 items-center rounded-md border border-control bg-surface',
          'data-hovered:border-control-hover data-focus-within:border-control-hover',
          'data-focus-within:outline-2 data-focus-within:outline-offset-2 data-focus-within:outline-focus',
          'data-invalid:border-2 data-invalid:border-danger',
          'data-disabled:border-control-disabled data-disabled:bg-surface-sunken',
          hideStepper ? 'w-full' : 'w-40',
        )}
      >
        {hideStepper ? null : (
          <AriaButton slot="decrement" className={STEP}>
            <Minus aria-hidden="true" size={20} />
          </AriaButton>
        )}
        <Input
          id={id}
          inputMode="numeric"
          placeholder={placeholder}
          className={cx(
            'h-full min-w-0 flex-1 bg-transparent text-base text-fg tabular-nums outline-none placeholder:text-fg-muted focus:outline-none',
            'data-disabled:text-fg-disabled',
            hideStepper ? 'px-3' : 'text-center',
          )}
        />
        {hideStepper ? null : (
          <AriaButton slot="increment" className={STEP}>
            <Plus aria-hidden="true" size={20} />
          </AriaButton>
        )}
      </Group>
      {errorMessage ? (
        <FieldError className="flex items-start gap-1.5 text-sm text-danger-fg">
          <TriangleAlert aria-hidden="true" size={16} className="mt-0.5 shrink-0 text-danger" />
          <span>{errorMessage}</span>
        </FieldError>
      ) : description ? (
        <Text slot="description" className="text-sm text-fg-muted">
          {description}
        </Text>
      ) : null}
    </AriaNumberField>
  );
}
