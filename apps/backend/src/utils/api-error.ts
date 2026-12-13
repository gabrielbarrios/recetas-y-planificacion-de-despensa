import type { ApiErrorBody, ApiErrorCode, ApiErrorDetail } from '@despensa/shared';

type ErrorDetails = NonNullable<ApiErrorBody['error']['details']>;

/**
 * Error with the public shape of docs/API_SPECIFICATION.md §1. Anything thrown
 * as an ApiError reaches the client verbatim through the api-format middleware.
 */
export class ApiError extends Error {
  readonly status: number;
  readonly code: ApiErrorCode;
  readonly details?: ErrorDetails;
  readonly headers: Record<string, string>;

  constructor(
    status: number,
    code: ApiErrorCode,
    message: string,
    details?: ErrorDetails,
    headers: Record<string, string> = {},
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
    this.headers = headers;
  }

  toBody(): ApiErrorBody {
    return {
      error: {
        status: this.status,
        code: this.code,
        message: this.message,
        ...(this.details === undefined ? {} : { details: this.details }),
      },
    };
  }
}

/** Default user-facing messages (es-MX) per error code. */
export const MESSAGES = {
  badRequest: 'La petición no es válida.',
  unauthenticated: 'Tu sesión no es válida o expiró. Inicia sesión de nuevo.',
  invalidCredentials: 'Usuario o contraseña incorrectos',
  forbidden: 'No tienes permiso para realizar esta acción.',
  notFound: 'No se encontró lo que buscas.',
  validation: 'Revisa los datos marcados.',
  invalidField: 'Dato inválido.',
  rateLimited: 'Demasiados intentos. Espera un momento y vuelve a intentar.',
  payloadTooLarge: 'La petición es demasiado grande.',
  versionConflict: 'Este elemento cambió en otro dispositivo.',
  internal: 'Ocurrió un error inesperado. Intenta de nuevo más tarde.',
} as const;

export const badRequest = (message: string = MESSAGES.badRequest, details?: ApiErrorDetail[]) =>
  new ApiError(400, 'BAD_REQUEST', message, details);

export const unauthenticated = (message: string = MESSAGES.unauthenticated) =>
  new ApiError(401, 'UNAUTHENTICATED', message);

export const forbidden = (message: string = MESSAGES.forbidden) =>
  new ApiError(403, 'FORBIDDEN', message);

export const notFound = (message: string = MESSAGES.notFound) =>
  new ApiError(404, 'NOT_FOUND', message);

export const duplicate = (message: string, details: DuplicateDetail[]) =>
  new ApiError(409, 'DUPLICATE', message, details);

export const versionConflict = (current: unknown) =>
  new ApiError(409, 'VERSION_CONFLICT', MESSAGES.versionConflict, { current });

export const validationError = (details: ApiErrorDetail[], message: string = MESSAGES.validation) =>
  new ApiError(422, 'VALIDATION_ERROR', message, details);

export const rateLimited = (retryAfterSeconds: number) =>
  new ApiError(429, 'RATE_LIMITED', MESSAGES.rateLimited, undefined, {
    'Retry-After': String(Math.max(1, Math.ceil(retryAfterSeconds))),
  });

/** A detail of DUPLICATE that also names the record already holding the value. */
export interface DuplicateDetail extends ApiErrorDetail {
  /** uid of the caller's own record that already has that value, so the client can reuse it. */
  existingUid?: string;
}

export const inUse = (message: string) => new ApiError(409, 'IN_USE', message);

export const referenceNotFound = (
  details: ApiErrorDetail[],
  message = 'La receta usa elementos que ya no existen. Revisa los datos marcados.',
) => new ApiError(422, 'REFERENCE_NOT_FOUND', message, details);

export const fileTooLarge = (maxBytes: number) =>
  new ApiError(
    413,
    'FILE_TOO_LARGE',
    `La imagen debe pesar máximo ${Math.round(maxBytes / (1024 * 1024))} MB.`,
  );

export const unsupportedMediaType = (message = 'La imagen debe ser un archivo JPEG, PNG o WebP.') =>
  new ApiError(415, 'UNSUPPORTED_MEDIA_TYPE', message);
