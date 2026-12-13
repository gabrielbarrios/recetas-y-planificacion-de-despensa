import { TriangleAlert } from 'lucide-react';
import type { ReactNode } from 'react';

export interface FieldMessageProps {
  /** id referenced by the control's `aria-describedby`. */
  id: string;
  errorMessage?: string;
  description?: ReactNode;
}

/**
 * Line under a control that is not a React Aria field: the error (icon +
 * text, never color alone) or, without one, the help text.
 */
export function FieldMessage({ id, errorMessage, description }: FieldMessageProps) {
  if (errorMessage) {
    return (
      <p id={id} className="flex items-start gap-1.5 text-sm text-danger-fg">
        <TriangleAlert aria-hidden="true" size={16} className="mt-0.5 shrink-0 text-danger" />
        <span>{errorMessage}</span>
      </p>
    );
  }
  if (description) {
    return (
      <p id={id} className="text-sm text-fg-muted">
        {description}
      </p>
    );
  }
  return null;
}

/** Classes of a text input drawn outside React Aria's `Input` (same look as TextField). */
export const INPUT_BASE =
  'w-full rounded-md border border-control bg-surface text-base text-fg placeholder:text-fg-muted ' +
  'transition-colors duration-(--duration-fast) hover:border-control-hover focus:border-control-hover ' +
  'disabled:cursor-not-allowed disabled:border-control-disabled disabled:bg-surface-sunken ' +
  'disabled:text-fg-disabled aria-invalid:border-2 aria-invalid:border-danger';
