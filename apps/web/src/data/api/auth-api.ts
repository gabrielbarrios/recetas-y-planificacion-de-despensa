import type {
  AuthResponse,
  ForgotPasswordInput,
  LoginInput,
  RegisterInput,
  ResetPasswordInput,
  SessionUser,
} from '@despensa/types';
import { authResponseSchema, sessionUserSchema } from '@despensa/validation';
import type { ApiClient } from './client';
import { ApiError } from './errors';

function parseAuth(response: unknown): AuthResponse {
  const parsed = authResponseSchema.safeParse(response);
  if (!parsed.success) {
    throw new ApiError({
      status: 502,
      code: 'INTERNAL_ERROR',
      message: 'Unexpected auth response.',
    });
  }
  return parsed.data;
}

/** Session endpoints (docs/API_SPECIFICATION.md §2). All of them need a connection. */
export function createAuthApi(client: ApiClient) {
  return {
    async register(input: RegisterInput): Promise<AuthResponse> {
      const response = await client.request('POST', '/auth/local/register', {
        body: { username: input.username, email: input.email, password: input.password },
        auth: false,
        sessionRoute: true,
      });
      return parseAuth(response);
    },

    async login(input: LoginInput): Promise<AuthResponse> {
      const response = await client.request('POST', '/auth/local', {
        body: { identifier: input.identifier, password: input.password },
        auth: false,
        sessionRoute: true,
      });
      return parseAuth(response);
    },

    async forgotPassword(input: ForgotPasswordInput): Promise<void> {
      await client.request('POST', '/auth/forgot-password', {
        body: { email: input.email },
        auth: false,
      });
    },

    async resetPassword(input: ResetPasswordInput): Promise<AuthResponse> {
      const response = await client.request('POST', '/auth/reset-password', {
        body: {
          code: input.code,
          password: input.password,
          passwordConfirmation: input.passwordConfirmation,
        },
        auth: false,
        sessionRoute: true,
      });
      return parseAuth(response);
    },

    /** Revokes the session on the server and clears the refresh cookie. */
    async logout(): Promise<void> {
      await client.request('POST', '/auth/logout', {
        body: {},
        sessionRoute: true,
        timeoutMs: 8000,
      });
    },

    async me(): Promise<SessionUser> {
      const response = await client.request('GET', '/users/me');
      const parsed = sessionUserSchema.safeParse(response);
      if (!parsed.success) {
        throw new ApiError({
          status: 502,
          code: 'INTERNAL_ERROR',
          message: 'Unexpected user response.',
        });
      }
      return parsed.data;
    },
  };
}

export type AuthApi = ReturnType<typeof createAuthApi>;
