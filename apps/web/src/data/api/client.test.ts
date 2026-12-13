import { describe, expect, it, vi } from 'vitest';
import { createInMemoryLocks, type RefreshTokenStorage } from '@/platform';
import { createFakeServer, errorResponse } from '@/test/fake-server';
import { ApiClient } from './client';
import { ApiError, NetworkError } from './errors';

const cookieStorage: RefreshTokenStorage = {
  mode: 'cookie',
  load: async () => null,
  save: async () => undefined,
  clear: async () => undefined,
};

function setup(options: { refreshTokens?: RefreshTokenStorage; timeoutMs?: number } = {}) {
  const server = createFakeServer();
  const onSessionExpired = vi.fn<() => void>();
  const onReachability = vi.fn<(reachable: boolean) => void>();
  const client = new ApiClient({
    baseUrl: 'http://api.test/api/',
    fetch: server.fetch,
    runExclusive: createInMemoryLocks(),
    refreshTokens: options.refreshTokens ?? cookieStorage,
    timeoutMs: options.timeoutMs,
    onSessionExpired,
    onReachability,
  });
  client.setAccessToken(server.validToken);
  return { server, client, onSessionExpired, onReachability };
}

describe('ApiClient', () => {
  describe('requests', () => {
    it('sends JSON with the bearer token, the idempotency key and credentials', async () => {
      const { server, client } = setup();

      const response = await client.request<{ data: { version: number } }>('PUT', '/stores/abc', {
        body: { baseVersion: 0, data: { name: 'Mercado' } },
        idempotencyKey: 'op-123',
      });

      expect(response.data.version).toBe(1);
      const [call] = server.calls;
      expect(call?.path).toBe('/stores/abc');
      expect(call?.headers.get('Authorization')).toBe(`Bearer ${server.validToken}`);
      expect(call?.headers.get('Idempotency-Key')).toBe('op-123');
      expect(call?.headers.get('Content-Type')).toBe('application/json');
      expect(call?.credentials).toBe('include');
      expect(call?.headers.has('x-strapi-refresh-cookie')).toBe(false);
    });

    it('adds query parameters, skipping undefined ones', async () => {
      const { server, client } = setup();
      await client.request('GET', '/sync/changes', { query: { cursor: 5, limit: undefined } });
      expect(server.calls[0]?.query.toString()).toBe('cursor=5');
    });

    it('returns undefined for 204 responses', async () => {
      const { client } = setup();
      await client.request('PUT', '/stores/abc', {
        body: { baseVersion: 0, data: { name: 'Mercado' } },
      });
      await expect(
        client.request('DELETE', '/stores/abc', { query: { baseVersion: 1 } }),
      ).resolves.toBeUndefined();
    });

    it('does not send the token to public routes', async () => {
      const { server, client } = setup();
      server.intercept(() => new Response(JSON.stringify({ ok: true }), { status: 200 }));
      await client.request('POST', '/auth/forgot-password', {
        body: { email: 'a@b.mx' },
        auth: false,
      });
      expect(server.calls[0]?.headers.has('Authorization')).toBe(false);
    });

    it('asks for the httpOnly refresh cookie only on session routes', async () => {
      const { server, client } = setup();
      server.intercept(() => new Response(JSON.stringify({ jwt: 'x', user: {} }), { status: 200 }));
      await client.request('POST', '/auth/local', { body: {}, auth: false, sessionRoute: true });
      expect(server.calls[0]?.headers.get('x-strapi-refresh-cookie')).toBe('httpOnly');
    });
  });

  describe('errors', () => {
    it('turns the API error format into a typed ApiError', async () => {
      const { server, client } = setup();
      server.intercept(() =>
        errorResponse(422, 'VALIDATION_ERROR', 'Datos inválidos.', [
          { path: 'name', message: 'Escribe el nombre.' },
        ]),
      );

      const error = await client
        .request('PUT', '/stores/abc', { body: {} })
        .catch((caught: unknown) => caught);

      expect(error).toBeInstanceOf(ApiError);
      expect(error).toMatchObject({
        status: 422,
        code: 'VALIDATION_ERROR',
        message: 'Datos inválidos.',
      });
      expect((error as ApiError).fieldErrors).toEqual([
        { path: 'name', message: 'Escribe el nombre.' },
      ]);
    });

    it('keeps the conflict details and the Retry-After header', async () => {
      const { server, client } = setup();
      server.intercept(() =>
        errorResponse(409, 'VERSION_CONFLICT', 'Cambió.', { current: { uid: 'abc', version: 4 } }),
      );
      await expect(client.request('PUT', '/stores/abc', { body: {} })).rejects.toMatchObject({
        code: 'VERSION_CONFLICT',
        details: { current: { uid: 'abc', version: 4 } },
      });

      server.intercept(() =>
        errorResponse(429, 'RATE_LIMITED', 'Espera.', undefined, { 'Retry-After': '42' }),
      );
      await expect(client.request('GET', '/stores')).rejects.toMatchObject({
        status: 429,
        retryAfterSeconds: 42,
      });
    });

    it('still produces an ApiError when the body is not in our format', async () => {
      const { server, client } = setup();
      server.intercept(() => new Response('<html>Bad Gateway</html>', { status: 502 }));
      await expect(client.request('GET', '/stores')).rejects.toMatchObject({
        name: 'ApiError',
        status: 502,
        code: 'INTERNAL_ERROR',
      });
    });

    it('distinguishes "no answer" (NetworkError) from an HTTP error', async () => {
      const { server, client, onReachability } = setup();
      server.intercept(() => {
        throw new TypeError('Failed to fetch');
      });

      const error = await client.request('GET', '/stores').catch((caught: unknown) => caught);

      expect(error).toBeInstanceOf(NetworkError);
      expect(error).toMatchObject({ reason: 'unreachable' });
      expect(onReachability).toHaveBeenLastCalledWith(false);

      server.intercept(() => errorResponse(500, 'INTERNAL_ERROR', 'Falló.'));
      await expect(client.request('GET', '/stores')).rejects.toBeInstanceOf(ApiError);
      // An HTTP error is still an answer: the server is reachable.
      expect(onReachability).toHaveBeenLastCalledWith(true);
    });

    it('aborts and reports a timeout when the server does not answer in time', async () => {
      const { server, client } = setup({ timeoutMs: 20 });
      server.intercept(
        (call) =>
          new Promise<Response>((_, reject) => {
            void call;
            // Honors the abort signal like a real fetch would.
            setTimeout(() => reject(new DOMException('Aborted', 'AbortError')), 40);
          }),
      );
      await expect(client.request('GET', '/stores')).rejects.toMatchObject({
        name: 'NetworkError',
        reason: 'timeout',
      });
    });
  });

  describe('token refresh', () => {
    it('renews the token on 401 and retries the request once', async () => {
      const { server, client } = setup();
      server.expireAccessToken();

      const response = await client.request<{ data: { changes: unknown[] } }>(
        'GET',
        '/sync/changes',
      );

      expect(response.data.changes).toEqual([]);
      expect(server.callsTo('POST', '/auth/refresh')).toHaveLength(1);
      const feedCalls = server.callsTo('GET', '/sync/changes');
      expect(feedCalls).toHaveLength(2);
      expect(feedCalls[1]?.headers.get('Authorization')).toBe(`Bearer ${server.validToken}`);
      const [refresh] = server.callsTo('POST', '/auth/refresh');
      expect(refresh?.headers.get('x-strapi-refresh-cookie')).toBe('httpOnly');
      expect(refresh?.credentials).toBe('include');
      expect(refresh?.headers.has('Authorization')).toBe(false);
    });

    it('shares a single refresh among concurrent requests (single flight)', async () => {
      const { server, client, onSessionExpired } = setup();
      server.expireAccessToken();

      const results = await Promise.all([
        client.request('GET', '/sync/changes'),
        client.request('GET', '/sync/changes', { query: { cursor: 1 } }),
        client.request('PUT', '/stores/abc', {
          body: { baseVersion: 0, data: { name: 'Mercado' } },
        }),
        client.request('GET', '/sync/changes', { query: { cursor: 2 } }),
      ]);

      expect(results).toHaveLength(4);
      // A second refresh with the already-rotated token would end the session.
      expect(server.callsTo('POST', '/auth/refresh')).toHaveLength(1);
      expect(onSessionExpired).not.toHaveBeenCalled();
      expect(server.records.get('abc')?.version).toBe(1);
    });

    it('gets a token first when it has none in memory (page reload)', async () => {
      const { server, client } = setup();
      client.setAccessToken(null);

      await client.request('GET', '/sync/changes');

      expect(server.callsTo('POST', '/auth/refresh')).toHaveLength(1);
      expect(server.callsTo('GET', '/sync/changes')).toHaveLength(1);
    });

    it('ends the session when the refresh token is rejected', async () => {
      const { server, client, onSessionExpired } = setup();
      server.expireAccessToken();
      server.rejectRefresh();

      await expect(client.request('GET', '/sync/changes')).rejects.toMatchObject({
        name: 'ApiError',
        status: 401,
        code: 'UNAUTHENTICATED',
      });
      expect(onSessionExpired).toHaveBeenCalledTimes(1);
      expect(client.hasAccessToken()).toBe(false);
    });

    it('does not end the session when the refresh fails for lack of network', async () => {
      const { server, client, onSessionExpired } = setup();
      server.expireAccessToken();
      server.intercept((call, proceed) => {
        if (call.path === '/auth/refresh') throw new TypeError('Failed to fetch');
        return proceed();
      });

      await expect(client.request('GET', '/sync/changes')).rejects.toBeInstanceOf(NetworkError);
      expect(onSessionExpired).not.toHaveBeenCalled();
    });

    it('gives up after one retry if the new token is rejected too', async () => {
      const { server, client, onSessionExpired } = setup();
      server.intercept((call, proceed) =>
        call.path === '/sync/changes' ? errorResponse(401, 'UNAUTHENTICATED', 'No.') : proceed(),
      );

      await expect(client.request('GET', '/sync/changes')).rejects.toMatchObject({ status: 401 });
      expect(server.callsTo('GET', '/sync/changes')).toHaveLength(2);
      expect(server.callsTo('POST', '/auth/refresh')).toHaveLength(1);
      expect(onSessionExpired).toHaveBeenCalledTimes(1);
    });

    it('sends and stores the refresh token in the body when there is no cookie (Android)', async () => {
      let stored: string | null = 'refresh-1';
      const secure: RefreshTokenStorage = {
        mode: 'secure-storage',
        load: async () => stored,
        save: async (token) => {
          stored = token;
        },
        clear: async () => {
          stored = null;
        },
      };
      const { server, client } = setup({ refreshTokens: secure });
      server.intercept((call, proceed) =>
        call.path === '/auth/refresh'
          ? new Response(JSON.stringify({ jwt: 'token-new', refreshToken: 'refresh-2' }), {
              status: 200,
            })
          : proceed(),
      );

      await expect(client.refreshSession()).resolves.toBe('token-new');

      const [refresh] = server.callsTo('POST', '/auth/refresh');
      expect(refresh?.body).toEqual({ refreshToken: 'refresh-1' });
      expect(refresh?.headers.has('x-strapi-refresh-cookie')).toBe(false);
      expect(stored).toBe('refresh-2');
    });
  });
});
