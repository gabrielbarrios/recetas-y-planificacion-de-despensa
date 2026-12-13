'use client';

import { Eye, EyeOff, TriangleAlert } from 'lucide-react';
import { useState, type ComponentPropsWithRef, type ReactNode } from 'react';
import {
  FieldError,
  Input,
  Label,
  Text,
  TextField as AriaTextField,
  ToggleButton,
} from 'react-aria-components';
import { cx } from './cx';
import { Spinner } from './spinner';

type NativeInputProps = Pick<
  ComponentPropsWithRef<'input'>,
  | 'ref'
  | 'name'
  | 'value'
  | 'defaultValue'
  | 'onChange'
  | 'onBlur'
  | 'placeholder'
  | 'autoComplete'
  | 'autoCapitalize'
  | 'autoCorrect'
  | 'spellCheck'
  | 'inputMode'
  | 'maxLength'
  | 'enterKeyHint'
>;

export interface TextFieldProps extends NativeInputProps {
  label: string;
  /** `password` adds the show/hide button. */
  type?: 'text' | 'email' | 'password' | 'search' | 'tel' | 'url';
  /** Help text under the field. Replaced by the error while there is one. */
  description?: ReactNode;
  /** Error message; its presence marks the field as invalid. */
  errorMessage?: string;
  /** Fields are required unless stated otherwise; optional ones say so in the label. */
  isOptional?: boolean;
  isDisabled?: boolean;
  isReadOnly?: boolean;
  /** Remote validation in progress (spinner at the end, aria-busy). */
  isBusy?: boolean;
  /** 20 px decorative icon at the start of the field. */
  icon?: ReactNode;
  /** id of the input, for links from an error summary. */
  id?: string;
  className?: string;
}

/**
 * DESIGN_SYSTEM §5.2. Label, input and help/error are wired by React Aria
 * (`aria-describedby`, `aria-invalid`). Works with React Hook Form's
 * `register()` spread: the native handlers and ref reach the `<input>`.
 */
export function TextField({
  label,
  type = 'text',
  description,
  errorMessage,
  isOptional = false,
  isDisabled,
  isReadOnly,
  isBusy = false,
  icon,
  id,
  className,
  ref,
  name,
  value,
  defaultValue,
  onChange,
  onBlur,
  ...inputProps
}: TextFieldProps) {
  const [revealed, setRevealed] = useState(false);
  const isPassword = type === 'password';
  const isInvalid = Boolean(errorMessage);
  const hasTrailing = isPassword || isBusy;

  return (
    <AriaTextField
      isInvalid={isInvalid}
      isRequired={!isOptional}
      isDisabled={isDisabled}
      isReadOnly={isReadOnly}
      // Native validation bubbles are replaced by our own messages.
      validationBehavior="aria"
      className={cx('group flex flex-col gap-1.5', className)}
    >
      <Label className="text-sm font-medium text-fg group-data-disabled:text-fg-muted">
        {label}
        {isOptional ? <span className="font-normal text-fg-muted"> (opcional)</span> : null}
      </Label>

      <div className="relative">
        {icon ? (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-fg-muted"
          >
            {icon}
          </span>
        ) : null}
        <Input
          {...inputProps}
          id={id}
          ref={ref}
          name={name}
          value={value}
          defaultValue={defaultValue}
          onChange={onChange}
          onBlur={onBlur}
          type={isPassword && revealed ? 'text' : type}
          aria-busy={isBusy || undefined}
          className={cx(
            'h-12 w-full rounded-md border border-control bg-surface text-base text-fg placeholder:text-fg-muted',
            'transition-colors duration-(--duration-fast)',
            'data-hovered:border-control-hover data-focused:border-control-hover',
            'data-disabled:cursor-not-allowed data-disabled:border-control-disabled data-disabled:bg-surface-sunken',
            'data-disabled:text-fg-disabled read-only:border-line read-only:bg-surface-sunken',
            // 2 px error border; padding shrinks 1 px so the text does not move.
            'data-invalid:border-2 data-invalid:border-danger',
            icon ? 'pl-10 data-invalid:pl-[39px]' : 'pl-4 data-invalid:pl-[15px]',
            hasTrailing ? 'pr-12 data-invalid:pr-[47px]' : 'pr-4 data-invalid:pr-[15px]',
          )}
        />
        {isPassword ? (
          <ToggleButton
            isSelected={revealed}
            onChange={setRevealed}
            isDisabled={isDisabled}
            aria-label="Mostrar contraseña"
            className={cx(
              'absolute top-0.5 right-0.5 inline-flex size-11 cursor-pointer items-center justify-center rounded-md',
              'text-fg-muted data-hovered:bg-surface-sunken data-hovered:text-fg data-pressed:bg-neutral-200',
              'data-disabled:cursor-not-allowed data-disabled:text-control-disabled',
            )}
          >
            {revealed ? (
              <EyeOff aria-hidden="true" size={20} />
            ) : (
              <Eye aria-hidden="true" size={20} />
            )}
          </ToggleButton>
        ) : isBusy ? (
          <span className="pointer-events-none absolute top-1/2 right-3.5 -translate-y-1/2 text-fg-muted">
            <Spinner />
          </span>
        ) : null}
      </div>

      {isInvalid ? (
        <FieldError className="flex items-start gap-1.5 text-sm text-danger-fg">
          <TriangleAlert aria-hidden="true" size={16} className="mt-0.5 shrink-0 text-danger" />
          <span>{errorMessage}</span>
        </FieldError>
      ) : description ? (
        <Text slot="description" className="text-sm text-fg-muted">
          {description}
        </Text>
      ) : null}
    </AriaTextField>
  );
}
