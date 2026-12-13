import { API_ERROR_CODES, type ApiErrorCode, type ApiErrorDetail } from '@despensa/shared';

/** The server answered with an error status (docs/API_SPECIFICATION.md §1). */
export class ApiError extends Error {
  override readonly name = 'ApiError';
  readonly status: number;
  readonly code: ApiErrorCode;
  readonly details: unknown;
  /** Seconds from the Retry-After header, when present (429). */
  readonly retryAfterSeconds: number | null;

  constructor(init: {
    status: number;
    code: ApiErrorCode;
    message: string;
    details?: unknown;
    retryAfterSeconds?: number | null;
  }) {
    super(init.message);
    this.status = init.status;
    this.code = init.code;
    this.details = init.details;
    this.retryAfterSeconds = init.retryAfterSeconds ?? null;
  }

  /** Field errors of VALIDATION_ERROR and DUPLICATE responses. */
  get fieldErrors(): ApiErrorDetail[] {
    if (!Array.isArray(this.details)) return [];
    return this.details.filter(
      (item): item is ApiErrorDetail =>
        typeof item === 'object' &&
        item !== null &&
        typeof (item as ApiErrorDetail).path === 'string' &&
        typeof (item as ApiErrorDetail).message === 'string',
    );
  }
}

/** No answer from the server: offline, DNS, CORS, connection reset or timeout. */
export class NetworkError extends Error {
  override readonly name = 'NetworkError';
  readonly reason: 'unreachable' | 'timeout';

  constructor(reason: 'unreachable' | 'timeout', options?: { cause?: unknown }) {
    super(
      reason === 'timeout' ? 'The request timed out.' : 'The server could not be reached.',
      options,
    );
    this.reason = reason;
  }
}

export function isApiError(error: unknown): error is ApiError {
  return error instanceof ApiError;
}

export function isNetworkError(error: unknown): error is NetworkError {
  return error instanceof NetworkError;
}

const STATUS_CODES: Record<number, ApiErrorCode> = {
  400: 'BAD_REQUEST',
  401: 'UNAUTHENTICATED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  410: 'CURSOR_EXPIRED',
  413: 'FILE_TOO_LARGE',
  415: 'UNSUPPORTED_MEDIA_TYPE',
  422: 'VALIDATION_ERROR',
  429: 'RATE_LIMITED',
};

function isKnownCode(value: unknown): value is ApiErrorCode {
  return typeof value === 'string' && (API_ERROR_CODES as readonly string[]).includes(value);
}

function parseRetryAfter(header: string | null): number | null {
  if (!header) return null;
  const seconds = Number(header);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds;
  const date = Date.parse(header);
  return Number.isNaN(date) ? null : Math.max(0, Math.round((date - Date.now()) / 1000));
}

/** Builds an ApiError from a non-2xx response, whatever its body looks like. */
export async function toApiError(response: Response): Promise<ApiError> {
  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    // Not JSON (proxy error page, empty body): fall back to the status alone.
  }
  const error =
    typeof body === 'object' && body !== null && 'error' in body
      ? (body as { error: unknown }).error
      : null;
  const fields =
    typeof error === 'object' && error !== null ? (error as Record<string, unknown>) : {};

  const fallbackCode: ApiErrorCode =
    STATUS_CODES[response.status] ?? (response.status >= 500 ? 'INTERNAL_ERROR' : 'BAD_REQUEST');
  return new ApiError({
    status: response.status,
    code: isKnownCode(fields.code) ? fields.code : fallbackCode,
    message: typeof fields.message === 'string' ? fields.message : `HTTP ${response.status}`,
    details: fields.details,
    retryAfterSeconds: parseRetryAfter(response.headers.get('Retry-After')),
  });
}
