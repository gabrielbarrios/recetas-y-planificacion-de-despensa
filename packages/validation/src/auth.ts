import { z } from 'zod';

/** 3-30 chars: letters, digits, underscore and dot. */
export const usernameSchema = z
  .string({ error: 'Escribe un nombre de usuario.' })
  .trim()
  .min(3, 'El nombre de usuario debe tener al menos 3 caracteres.')
  .max(30, 'El nombre de usuario debe tener máximo 30 caracteres.')
  .regex(/^[A-Za-z0-9_.]+$/, 'Usa solo letras, números, punto y guion bajo.');

export const emailSchema = z
  .string({ error: 'Escribe tu correo electrónico.' })
  .trim()
  .min(1, 'Escribe tu correo electrónico.')
  .max(254, 'El correo es demasiado largo.')
  .pipe(z.email('Escribe un correo válido, por ejemplo nombre@dominio.com.'));

/**
 * bcrypt, which Strapi uses to hash passwords, only reads the first 72 bytes
 * and Strapi rejects anything longer. The limit is in bytes: accented letters
 * and emoji take more than one.
 */
export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_BYTES = 72;

/** Length of the UTF-8 encoding, without depending on DOM or Node globals. */
function utf8Length(value: string): number {
  let bytes = 0;
  for (const char of value) {
    const codePoint = char.codePointAt(0) ?? 0;
    bytes += codePoint < 0x80 ? 1 : codePoint < 0x800 ? 2 : codePoint < 0x10000 ? 3 : 4;
  }
  return bytes;
}

/**
 * False when the text has a lone UTF-16 surrogate. Such a string has no valid
 * UTF-8 form, and bcryptjs spins for seconds trying to hash it, so it must
 * never reach the password hasher.
 */
export function isWellFormedText(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const unit = value.charCodeAt(index);
    if (unit >= 0xd800 && unit <= 0xdbff) {
      const next = value.charCodeAt(index + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return false;
      index += 1;
    } else if (unit >= 0xdc00 && unit <= 0xdfff) {
      return false;
    }
  }
  return true;
}

export const passwordSchema = z
  .string({ error: 'Escribe una contraseña.' })
  .min(PASSWORD_MIN_LENGTH, 'La contraseña debe tener al menos 8 caracteres.')
  .refine(isWellFormedText, { message: 'La contraseña tiene caracteres que no son válidos.' })
  .refine((value) => utf8Length(value) <= PASSWORD_MAX_BYTES, {
    message: 'La contraseña debe tener máximo 72 caracteres.',
  });

export const registerSchema = z.object({
  username: usernameSchema,
  email: emailSchema,
  password: passwordSchema,
});

export const loginSchema = z.object({
  identifier: z
    .string({ error: 'Escribe tu usuario o correo.' })
    .trim()
    .min(1, 'Escribe tu usuario o correo.')
    .max(254),
  password: z.string({ error: 'Escribe tu contraseña.' }).min(1, 'Escribe tu contraseña.').max(128),
});

export const forgotPasswordSchema = z.object({ email: emailSchema });

export const resetPasswordSchema = z
  .object({
    code: z.string().min(1, 'El enlace no es válido o ya venció.'),
    password: passwordSchema,
    passwordConfirmation: z.string({ error: 'Confirma tu contraseña.' }),
  })
  .refine((value) => value.password === value.passwordConfirmation, {
    path: ['passwordConfirmation'],
    message: 'Las contraseñas no coinciden.',
  });

/** Body of POST /auth/change-password (requires a session). */
export const changePasswordSchema = z
  .object({
    currentPassword: z
      .string({ error: 'Escribe tu contraseña actual.' })
      .min(1, 'Escribe tu contraseña actual.')
      .max(128),
    password: passwordSchema,
    passwordConfirmation: z.string({ error: 'Confirma tu contraseña.' }),
  })
  .refine((value) => value.password === value.passwordConfirmation, {
    path: ['passwordConfirmation'],
    message: 'Las contraseñas no coinciden.',
  })
  .refine((value) => value.password !== value.currentPassword, {
    path: ['password'],
    message: 'La contraseña nueva debe ser distinta a la actual.',
  });

/** Public shape of the signed-in user. Never includes internal fields. */
export const sessionUserSchema = z.object({
  id: z.number().int(),
  username: z.string(),
  email: z.string(),
});

/**
 * Auth responses (Strapi users-permissions in refresh mode).
 * `refreshToken` is only present when the client did NOT ask for the
 * httpOnly cookie (Android); web sends `x-strapi-refresh-cookie: httpOnly`.
 */
export const authResponseSchema = z.object({
  jwt: z.string(),
  refreshToken: z.string().optional(),
  user: sessionUserSchema,
});

export const refreshResponseSchema = z.object({
  jwt: z.string(),
  refreshToken: z.string().optional(),
});
