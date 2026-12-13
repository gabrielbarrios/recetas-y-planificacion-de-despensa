'use client';

import { Check, TriangleAlert } from 'lucide-react';
import type { ReactNode } from 'react';
import { Checkbox, CheckboxGroup, Label, Text } from 'react-aria-components';
import { Button } from './button';
import { cx } from './cx';

export interface ChipOption {
  value: string;
  label: string;
}

export interface ChipGroupProps {
  label: string;
  options: readonly ChipOption[];
  value: readonly string[];
  onChange: (value: string[]) => void;
  description?: ReactNode;
  errorMessage?: string;
  isDisabled?: boolean;
  /** Shows the "Marcar todos" / "Quitar todos" shortcut. */
  allowSelectAll?: boolean;
  id?: string;
  className?: string;
}

/**
 * DESIGN_SYSTEM §5.9: multiple choice drawn as chips. Each chip is a checkbox
 * ("marcado / sin marcar"); they wrap instead of scrolling sideways.
 */
export function ChipGroup({
  label,
  options,
  value,
  onChange,
  description,
  errorMessage,
  isDisabled,
  allowSelectAll = false,
  id,
  className,
}: ChipGroupProps) {
  const allSelected = options.length > 0 && options.every((option) => value.includes(option.value));

  return (
    <CheckboxGroup
      id={id}
      value={[...value]}
      onChange={onChange}
      isDisabled={isDisabled}
      isInvalid={Boolean(errorMessage)}
      validationBehavior="aria"
      className={cx('flex flex-col gap-2', className)}
    >
      <div className="flex min-h-6 flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <Label className="text-sm font-medium text-fg">{label}</Label>
        {allowSelectAll ? (
          <Button
            variant="link"
            className="text-sm"
            isDisabled={isDisabled}
            onPress={() => onChange(allSelected ? [] : options.map((option) => option.value))}
          >
            {allSelected ? 'Quitar todos' : 'Marcar todos'}
          </Button>
        ) : null}
      </div>
      <div className="flex flex-wrap gap-2">
        {options.map((option) => (
          <Checkbox
            key={option.value}
            value={option.value}
            className={cx(
              'inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-full border border-control bg-surface px-4',
              'text-sm font-medium text-fg transition-[background-color,border-color,transform] duration-(--duration-fast)',
              'data-hovered:border-control-hover data-hovered:bg-surface-sunken data-pressed:scale-[0.97]',
              // 2 px border when selected; the padding gives back that pixel.
              'data-selected:border-2 data-selected:border-primary data-selected:bg-primary-soft data-selected:pr-[15px] data-selected:pl-[11px]',
              'data-selected:font-semibold data-selected:text-primary-active',
              'data-selected:data-hovered:bg-primary-soft-strong',
              'data-focus-visible:outline-2 data-focus-visible:outline-offset-2 data-focus-visible:outline-focus',
              'data-disabled:cursor-not-allowed data-disabled:border-control-disabled data-disabled:bg-surface-sunken',
              'data-disabled:text-fg-disabled',
            )}
          >
            {({ isSelected }) => (
              <>
                {isSelected ? <Check aria-hidden="true" size={16} className="shrink-0" /> : null}
                <span>{option.label}</span>
              </>
            )}
          </Checkbox>
        ))}
      </div>
      {errorMessage ? (
        <Text slot="errorMessage" className="flex items-start gap-1.5 text-sm text-danger-fg">
          <TriangleAlert aria-hidden="true" size={16} className="mt-0.5 shrink-0 text-danger" />
          <span>{errorMessage}</span>
        </Text>
      ) : description ? (
        <Text slot="description" className="text-sm text-fg-muted">
          {description}
        </Text>
      ) : null}
    </CheckboxGroup>
  );
}
