/** Error codes returned by the API in `error.code` (docs/API_SPECIFICATION.md §1). */
export const API_ERROR_CODES = [
  'BAD_REQUEST',
  'UNAUTHENTICATED',
  'FORBIDDEN',
  'NOT_FOUND',
  'VERSION_CONFLICT',
  'DUPLICATE',
  'IN_USE',
  'CURSOR_EXPIRED',
  'FILE_TOO_LARGE',
  'UNSUPPORTED_MEDIA_TYPE',
  'VALIDATION_ERROR',
  'REFERENCE_NOT_FOUND',
  'RATE_LIMITED',
  'INTERNAL_ERROR',
] as const;

export type ApiErrorCode = (typeof API_ERROR_CODES)[number];

export interface ApiErrorDetail {
  path: string;
  message: string;
  /** Present on 409 DUPLICATE: uid of the record that already holds the name. */
  existingUid?: string;
}

export interface ApiErrorBody {
  error: {
    status: number;
    code: ApiErrorCode;
    message: string;
    /** Field errors for VALIDATION_ERROR; `{ current }` for VERSION_CONFLICT. */
    details?: ApiErrorDetail[] | { current: unknown } | Record<string, unknown>;
  };
}
