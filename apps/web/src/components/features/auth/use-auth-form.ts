'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { FieldErrors, FieldValues, Path, UseFormReturn } from 'react-hook-form';
import { describeAuthError, type AuthAction } from './auth-errors';
import type { SummaryItem } from './form-error-summary';

export interface AuthFormFeedback<TValues extends FieldValues> {
  /** Error for the whole form (server or connection), shown in an alert. */
  formError: string | null;
  clearFormError: () => void;
  /** Field errors as links for the summary; empty until a submit fails validation. */
  summary: SummaryItem[];
  summaryRef: React.RefObject<HTMLDivElement | null>;
  /** `handleSubmit`'s second argument: validation failed on submit. */
  onInvalid: (errors: FieldErrors<TValues>) => void;
  /** Maps a failed request onto the fields or the form alert. */
  reportFailure: (error: unknown) => void;
  fieldId: (name: Path<TValues>) => string;
}

/**
 * Shared behavior of the auth forms: summary with focus after an invalid
 * submit, server errors routed to their field, and one form-level alert.
 */
export function useAuthForm<TValues extends FieldValues>(
  form: UseFormReturn<TValues>,
  options: { action: AuthAction; idPrefix: string; fields: readonly Path<TValues>[] },
): AuthFormFeedback<TValues> {
  const { action, idPrefix, fields } = options;
  const [formError, setFormError] = useState<string | null>(null);
  const [showSummary, setShowSummary] = useState(false);
  const [focusRequest, setFocusRequest] = useState(0);
  const summaryRef = useRef<HTMLDivElement | null>(null);

  const fieldId = useCallback((name: Path<TValues>) => `${idPrefix}-${String(name)}`, [idPrefix]);

  const errors = form.formState.errors as Record<string, { message?: unknown } | undefined>;
  const summary: SummaryItem[] = showSummary
    ? fields.flatMap((name) => {
        const message = errors[name]?.message;
        return typeof message === 'string' ? [{ fieldId: fieldId(name), message }] : [];
      })
    : [];

  // The field errors can reach the render after the request to focus does, so
  // a request stays open until the summary is actually on screen.
  const handledFocusRequest = useRef(0);
  const summarySize = summary.length;
  useEffect(() => {
    if (focusRequest === handledFocusRequest.current || !summaryRef.current) return;
    handledFocusRequest.current = focusRequest;
    summaryRef.current.focus();
  }, [focusRequest, summarySize]);

  const onInvalid = useCallback(() => {
    setFormError(null);
    setShowSummary(true);
    setFocusRequest((count) => count + 1);
  }, []);

  const reportFailure = useCallback(
    (error: unknown) => {
      const failure = describeAuthError(error, action, fields);
      const entries = Object.entries(failure.fieldErrors) as Array<[Path<TValues>, string]>;
      for (const [name, message] of entries) form.setError(name, { type: 'server', message });
      setFormError(failure.formError);
      if (entries.length > 0) {
        setShowSummary(true);
        setFocusRequest((count) => count + 1);
      }
    },
    [action, fields, form],
  );

  return {
    formError,
    clearFormError: useCallback(() => setFormError(null), []),
    summary,
    summaryRef,
    onInvalid,
    reportFailure,
    fieldId,
  };
}
