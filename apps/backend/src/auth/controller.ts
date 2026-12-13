import { randomBytes } from 'node:crypto';
import type { Core } from '@strapi/strapi';
import type { ApiErrorDetail } from '@despensa/shared';
import {
  changePasswordSchema,
  forgotPasswordSchema,
  isWellFormedText,
  loginSchema,
  registerSchema,
  resetPasswordSchema,
} from '@despensa/validation';
import type { DespensaConfig } from '../../config/despensa';
import { USERS_TABLE } from '../sync/tables';
import {
  MESSAGES,
  duplicate,
  forbidden,
  unauthenticated,
  validationError,
} from '../utils/api-error';
import { requestBody, requireUser, type Ctx } from '../utils/context';
import { parseOrThrow } from '../utils/validate';
import { buildResetEmail, resetPasswordUrl } from './reset-email';
import { withRefreshLock } from './session-check';
import { toSessionUser } from './session-user';

const REFRESH_COOKIE_HEADER = 'x-strapi-refresh-cookie';
const DEFAULT_REFRESH_COOKIE = 'strapi_up_refresh';

type Action = (ctx: Ctx, ...rest: unknown[]) => Promise<unknown>;
export type AuthController = Record<string, Action>;

interface SessionsConfig {
  httpOnly?: boolean;
  cookie?: {
    name?: string;
    secure?: boolean;
    sameSite?: 'lax' | 'strict' | 'none';
    path?: string;
    domain?: string;
    maxAge?: number;
  };
}

interface UserRow {
  id: number;
  username: string;
  email: string;
  blocked?: boolean | null;
}

const DUPLICATE_MESSAGES = {
  username: 'Ese nombre de usuario ya está en uso.',
  email: 'Ya existe una cuenta con ese correo.',
} as const;

const setBody = (ctx: Ctx, body: unknown): void => {
  (ctx.request as { body?: unknown }).body = body;
};

const messageOf = (error: unknown): string =>
  typeof error === 'object' &&
  error !== null &&
  typeof (error as { message?: unknown }).message === 'string'
    ? (error as { message: string }).message
    : '';

const sessionsConfig = (strapi: Core.Strapi): SessionsConfig =>
  strapi.config.get<SessionsConfig>('plugin::users-permissions.sessions') ?? {};

const refreshCookieName = (strapi: Core.Strapi): string =>
  sessionsConfig(strapi).cookie?.name || DEFAULT_REFRESH_COOKIE;

const wantsRefreshCookie = (strapi: Core.Strapi, ctx: Ctx): boolean =>
  sessionsConfig(strapi).httpOnly === true || ctx.get(REFRESH_COOKIE_HEADER) === 'httpOnly';

/**
 * Gives auth responses their documented shape (docs/API_SPECIFICATION.md §2):
 * `user` is exactly `{ id, username, email }`, and when the client asked for
 * the httpOnly cookie the refresh token travels only there. The plugin does
 * the cookie part for login and refresh but not for register, reset-password
 * and change-password, which always answer with the token in the body.
 */
function finishAuthResponse(strapi: Core.Strapi, ctx: Ctx): void {
  const body = ctx.body as Record<string, unknown> | null | undefined;
  if (ctx.status !== 200 || !body || typeof body.jwt !== 'string') return;

  if (body.user) body.user = toSessionUser(body.user);

  if (typeof body.refreshToken === 'string' && wantsRefreshCookie(strapi, ctx)) {
    const cookie = sessionsConfig(strapi).cookie ?? {};
    ctx.cookies.set(refreshCookieName(strapi), body.refreshToken, {
      httpOnly: true,
      secure:
        typeof cookie.secure === 'boolean' ? cookie.secure : process.env.NODE_ENV === 'production',
      sameSite: cookie.sameSite ?? 'lax',
      path: cookie.path ?? '/',
      domain: cookie.domain,
      maxAge: cookie.maxAge,
      overwrite: true,
    });
    delete body.refreshToken;
  }
}

/** Users whose username or email match, ignoring case. */
async function findConflicts(
  strapi: Core.Strapi,
  username: string,
  email: string,
): Promise<ApiErrorDetail[]> {
  const rows: Pick<UserRow, 'username' | 'email'>[] = await strapi.db
    .connection(USERS_TABLE)
    .select('username', 'email')
    .whereRaw('lower(username) = ?', [username.toLowerCase()])
    .orWhereRaw('lower(email) = ?', [email.toLowerCase()]);

  const details: ApiErrorDetail[] = [];
  if (rows.some((row) => row.username?.toLowerCase() === username.toLowerCase())) {
    details.push({ path: 'username', message: DUPLICATE_MESSAGES.username });
  }
  if (rows.some((row) => row.email?.toLowerCase() === email.toLowerCase())) {
    details.push({ path: 'email', message: DUPLICATE_MESSAGES.email });
  }
  return details;
}

const duplicateAccount = (details: ApiErrorDetail[]) =>
  duplicate(
    details.length === 1 ? details[0].message : 'El usuario y el correo ya están registrados.',
    details,
  );

/** Unique index that fired when two registrations raced past the pre-check. */
function duplicateFromConstraint(error: unknown): ApiErrorDetail[] | null {
  const { code, constraint } = (error ?? {}) as { code?: unknown; constraint?: unknown };
  if (code !== '23505' || typeof constraint !== 'string') return null;
  if (constraint.includes('username'))
    return [{ path: 'username', message: DUPLICATE_MESSAGES.username }];
  if (constraint.includes('email')) return [{ path: 'email', message: DUPLICATE_MESSAGES.email }];
  return null;
}

/**
 * Wraps the users-permissions auth controller: bodies are validated with the
 * schemas of @despensa/validation before the plugin sees them, the plugin's
 * English errors become the documented codes, and responses are normalized.
 */
export function extendAuthController(
  original: AuthController,
  strapi: Core.Strapi,
): AuthController {
  return {
    ...original,

    /** POST /auth/local/register */
    async register(ctx) {
      const input = parseOrThrow(registerSchema, requestBody(ctx));

      const conflicts = await findConflicts(strapi, input.username, input.email);
      if (conflicts.length > 0) throw duplicateAccount(conflicts);

      setBody(ctx, input);
      try {
        await original.register(ctx);
      } catch (error) {
        const raced = duplicateFromConstraint(error);
        if (raced) throw duplicateAccount(raced);
        // Another registration got in between the check above and the insert.
        // Depending on where the plugin noticed, it fails with its own
        // "already taken" error, with Strapi's uniqueness validation (which
        // would go out as 422) or with the database index. Whatever the
        // form, if the account exists now the answer is the same 409.
        const conflicts = await findConflicts(strapi, input.username, input.email);
        if (conflicts.length > 0) throw duplicateAccount(conflicts);
        throw error;
      }
      finishAuthResponse(strapi, ctx);
    },

    /** POST /auth/local */
    async callback(ctx) {
      const raw = requestBody(ctx);
      const input = parseOrThrow(loginSchema, raw);
      // A malformed string cannot be anyone's password, and hashing it would
      // block the server (see isWellFormedText).
      if (!isWellFormedText(input.password) || !isWellFormedText(input.identifier)) {
        throw unauthenticated(MESSAGES.invalidCredentials);
      }
      const deviceId = (raw as { deviceId?: unknown } | null)?.deviceId;

      // The plugin matches usernames case-sensitively; usernames are unique
      // ignoring case, so resolve the stored spelling first.
      const match: Pick<UserRow, 'username'> | undefined = await strapi.db
        .connection(USERS_TABLE)
        .select('username')
        .whereRaw('lower(username) = ?', [input.identifier.toLowerCase()])
        .first();

      setBody(ctx, {
        identifier: match?.username ?? input.identifier,
        password: input.password,
        ...(typeof deviceId === 'string' && deviceId.length > 0 && deviceId.length <= 128
          ? { deviceId }
          : {}),
      });

      try {
        await original.callback(ctx);
      } catch (error) {
        const message = messageOf(error);
        if (message === 'Invalid identifier or password') {
          throw unauthenticated(MESSAGES.invalidCredentials);
        }
        if (message === 'Your account has been blocked by an administrator') {
          throw forbidden('Tu cuenta está bloqueada.');
        }
        throw error;
      }
      finishAuthResponse(strapi, ctx);
    },

    /**
     * POST /auth/forgot-password. Always answers `{ ok: true }`, whether the
     * address has an account or not. Replaces the plugin's action to send a
     * Spanish message with separate plain-text and HTML parts.
     */
    async forgotPassword(ctx) {
      const { email } = parseOrThrow(forgotPasswordSchema, requestBody(ctx));

      const user: UserRow | undefined = await strapi.db
        .connection(USERS_TABLE)
        .select('id', 'username', 'email', 'blocked')
        .whereRaw('lower(email) = ?', [email.toLowerCase()])
        .first();

      if (user && !user.blocked) {
        const code = randomBytes(64).toString('hex');
        await strapi
          .plugin('users-permissions')
          .service('user')
          .edit(user.id, { resetPasswordToken: code });

        const { webUrl, email: emailConfig } = strapi.config.get<DespensaConfig>('despensa');
        const message = buildResetEmail(user.username, resetPasswordUrl(webUrl, code));

        // Not awaited: the response must not depend on whether a message is
        // sent, in time or in outcome. Failures are only logged.
        void Promise.resolve(
          strapi
            .plugin('email')
            .service('email')
            .send({
              to: user.email,
              from: emailConfig.from,
              ...(emailConfig.replyTo ? { replyTo: emailConfig.replyTo } : {}),
              subject: message.subject,
              text: message.text,
              html: message.html,
            }),
        ).catch((error: unknown) => {
          strapi.log.error(`Could not send the password reset email: ${messageOf(error)}`);
        });
      }

      ctx.status = 200;
      ctx.body = { ok: true };
    },

    /** POST /auth/reset-password */
    async resetPassword(ctx) {
      const input = parseOrThrow(resetPasswordSchema, requestBody(ctx));
      setBody(ctx, input);

      try {
        await original.resetPassword(ctx);
      } catch (error) {
        if (messageOf(error) === 'Incorrect code provided') {
          throw validationError(
            [{ path: 'code', message: 'El enlace no es válido o ya venció.' }],
            'El enlace no es válido o ya venció. Solicita uno nuevo.',
          );
        }
        throw error;
      }
      finishAuthResponse(strapi, ctx);
    },

    /** POST /auth/change-password (requires a session) */
    async changePassword(ctx) {
      requireUser(ctx);
      const input = parseOrThrow(changePasswordSchema, requestBody(ctx));
      setBody(ctx, input);

      try {
        await original.changePassword(ctx);
      } catch (error) {
        if (messageOf(error) === 'The provided current password is invalid') {
          throw validationError([
            { path: 'currentPassword', message: 'La contraseña actual no es correcta.' },
          ]);
        }
        throw error;
      }
      finishAuthResponse(strapi, ctx);
    },

    /** POST /auth/refresh */
    async refresh(ctx) {
      const body = requestBody(ctx) as { refreshToken?: unknown } | null | undefined;
      const token = ctx.cookies.get(refreshCookieName(strapi)) || body?.refreshToken;
      // No token at all is the same situation as an expired one: sign in again.
      if (typeof token !== 'string' || token === '') throw unauthenticated();

      // One rotation at a time per session: of several simultaneous requests
      // with the same token only the first gets a new one.
      await withRefreshLock(strapi, token, () => original.refresh(ctx));
    },
  };
}

/** GET /users/me */
export async function me(ctx: Ctx): Promise<void> {
  ctx.body = toSessionUser(requireUser(ctx));
}
