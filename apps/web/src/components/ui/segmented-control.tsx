'use client';

import { Check } from 'lucide-react';
import type { ReactNode } from 'react';
import { FieldError, Label, Radio, RadioGroup, Text } from 'react-aria-components';
import { cx } from './cx';

export interface SegmentOption<T extends string> {
  value: T;
  label: string;
  /** Read instead of `label` by screen readers ("Costo económico" for "$"). */
  accessibleLabel?: string;
}

export interface SegmentedControlProps<T extends string> {
  label: string;
  options: ReadonlyArray<SegmentOption<T>>;
  value: T | null;
  onChange: (value: T) => void;
  description?: ReactNode;
  errorMessage?: string;
  isDisabled?: boolean;
  /** id of the group, for links from an error summary. */
  id?: string;
  className?: string;
}

/**
 * DESIGN_SYSTEM §5.8: two to four short exclusive options. A radio group for
 * assistive technology; the selected segment differs by border, weight and
 * icon, not only by color.
 */
export function SegmentedControl<T extends string>({
  label,
  options,
  value,
  onChange,
  description,
  errorMessage,
  isDisabled,
  id,
  className,
}: SegmentedControlProps<T>) {
  return (
    <RadioGroup
      id={id}
      value={value}
      onChange={(next) => onChange(next as T)}
      isDisabled={isDisabled}
      isInvalid={Boolean(errorMessage)}
      validationBehavior="aria"
      orientation="horizontal"
      className={cx('flex flex-col gap-1.5', className)}
    >
      <Label className="text-sm font-medium text-fg">{label}</Label>
      <div
        className={cx(
          'grid gap-1 rounded-md bg-surface-sunken p-1',
          // Four options do not fit in one line on the narrowest phones.
          options.length >= 4 ? 'grid-cols-2 sm:grid-cols-4' : 'auto-cols-fr grid-flow-col',
        )}
      >
        {options.map((option) => (
          <Radio
            key={option.value}
            value={option.value}
            aria-label={option.accessibleLabel}
            className={cx(
              'flex min-h-11 cursor-pointer items-center justify-center gap-1.5 rounded-[8px] border-2 border-transparent px-2',
              'text-center text-sm font-medium text-neutral-700 transition-colors duration-(--duration-fast)',
              'data-hovered:bg-neutral-200 data-selected:border-primary data-selected:bg-primary-soft',
              'data-selected:font-semibold data-selected:text-primary-active data-selected:shadow-xs',
              'data-focus-visible:outline-2 data-focus-visible:outline-offset-2 data-focus-visible:outline-focus',
              'data-disabled:cursor-not-allowed data-disabled:text-fg-disabled',
              'data-disabled:data-selected:border-control-disabled',
            )}
          >
            {({ isSelected }) => (
              <>
                {isSelected ? <Check aria-hidden="true" size={16} className="shrink-0" /> : null}
                <span>{option.label}</span>
              </>
            )}
          </Radio>
        ))}
      </div>
      {errorMessage ? (
        <FieldError className="text-sm text-danger-fg">{errorMessage}</FieldError>
      ) : description ? (
        <Text slot="description" className="text-sm text-fg-muted">
          {description}
        </Text>
      ) : null}
    </RadioGroup>
  );
}
