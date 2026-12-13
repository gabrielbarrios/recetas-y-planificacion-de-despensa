'use client';

import type { Ref } from 'react';
import { Alert } from './alert';
import { plural } from './sync-status-indicator';

export interface SummaryItem {
  /** id of the input the link jumps to. */
  fieldId: string;
  message: string;
}

export interface FormErrorSummaryProps {
  items: SummaryItem[];
  ref?: Ref<HTMLDivElement>;
  /**
   * `none` (default) when focus moves to the summary, which already makes
   * screen readers read it; `auto` when focus goes to the first field instead
   * and the summary has to announce itself.
   */
  announce?: 'auto' | 'none';
  className?: string;
}

/**
 * Error summary at the top of a form (DESIGN_SYSTEM §5.16, §7.5): shown after
 * a failed submit, with a link to every field that needs attention.
 */
export function FormErrorSummary({
  items,
  ref,
  announce = 'none',
  className,
}: FormErrorSummaryProps) {
  if (items.length === 0) return null;
  return (
    <Alert
      ref={ref}
      tabIndex={-1}
      variant="error"
      announce={announce}
      className={className}
      title={`Revisa ${plural(items.length, 'campo', 'campos')}`}
    >
      <ul className="flex list-disc flex-col gap-1 pl-4">
        {items.map(({ fieldId, message }) => (
          <li key={fieldId}>
            <a
              href={`#${fieldId}`}
              className="inline-block min-h-6 text-danger-fg underline underline-offset-[3px] hover:decoration-2"
              onClick={(event) => {
                event.preventDefault();
                document.getElementById(fieldId)?.focus();
              }}
            >
              {message}
            </a>
          </li>
        ))}
      </ul>
    </Alert>
  );
}
