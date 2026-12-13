import { isApiError, isNetworkError } from '@/data';

export type AuthAction = 'login' | 'register' | 'forgot' | 'reset';

export interface AuthFailure {
  /** Messages for specific fields, keyed by field name. */
  fieldErrors: Record<string, string>;
  /** Message for the whole form, shown in an alert above it. */
  formError: string | null;
}

const UNEXPECTED =
  'Algo salió mal de nuestro lado. Tus datos están a salvo; inténtalo de nuevo en un momento.';
const RATE_LIMITED = 'Demasiados intentos seguidos. Espera un minuto y vuelve a probar.';
const INVALID_LINK = 'El enlace no es válido o ya venció. Pide uno nuevo.';

const OFFLINE: Record<AuthAction, string> = {
  login:
    'No hay conexión. Iniciar sesión necesita internet; inténtalo de nuevo cuando la recuperes.',
  register:
    'No hay conexión. Crear tu cuenta necesita internet; inténtalo de nuevo cuando la recuperes.',
  forgot:
    'No hay conexión. Necesitas internet para pedir el enlace; inténtalo de nuevo cuando la recuperes.',
  reset:
    'No hay conexión. Necesitas internet para cambiar tu contraseña; inténtalo de nuevo cuando la recuperes.',
};

const DUPLICATE: Record<string, string> = {
  username: 'Ese nombre de usuario ya está en uso. Prueba con otro.',
  email: 'Ya hay una cuenta con ese correo. Inicia sesión o usa otro correo.',
};

/**
 * Turns a failed auth request into messages in the product's voice
 * (DESIGN_SYSTEM §8.3). Codes and technical details never reach the screen.
 */
export function describeAuthError(
  error: unknown,
  action: AuthAction,
  knownFields: readonly string[],
): AuthFailure {
  if (isNetworkError(error)) return { fieldErrors: {}, formError: OFFLINE[action] };
  if (!isApiError(error)) return { fieldErrors: {}, formError: UNEXPECTED };

  if (error.status === 429) return { fieldErrors: {}, formError: RATE_LIMITED };

  if (error.code === 'DUPLICATE') {
    const fieldErrors: Record<string, string> = {};
    for (const detail of error.fieldErrors) {
      const message = DUPLICATE[detail.path];
      if (message && knownFields.includes(detail.path)) fieldErrors[detail.path] = message;
    }
    if (Object.keys(fieldErrors).length > 0) return { fieldErrors, formError: null };
    return {
      fieldErrors: {},
      formError:
        'Ya existe una cuenta con ese nombre de usuario o ese correo. Prueba con otros datos.',
    };
  }

  if (action === 'login' && (error.status === 401 || error.status === 400)) {
    // Deliberately generic: never reveals whether the account exists.
    return {
      fieldErrors: {},
      formError: 'El usuario o la contraseña no coinciden. Revísalos e inténtalo de nuevo.',
    };
  }

  if (error.code === 'VALIDATION_ERROR') {
    const fieldErrors: Record<string, string> = {};
    for (const detail of error.fieldErrors) {
      if (knownFields.includes(detail.path)) fieldErrors[detail.path] = detail.message;
    }
    if (Object.keys(fieldErrors).length > 0) return { fieldErrors, formError: null };
  }

  if (action === 'reset' && error.status >= 400 && error.status < 500) {
    return { fieldErrors: {}, formError: INVALID_LINK };
  }

  return { fieldErrors: {}, formError: UNEXPECTED };
}
