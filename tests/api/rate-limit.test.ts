/**
 * Rate limits (API_SPECIFICATION §10) against a second backend instance
 * started with low limits: AUTH_RATE_LIMIT_MAX=3 per minute and
 * WRITE_RATE_LIMIT_MAX=5 per minute. Counters live in that process, so the
 * order of the tests in this file matters and each route is used by one test.
 */
import { describe, expect, it } from 'vitest';
import { call, expectError, type ApiResponse, type TestUser } from '../support/api';
import { LIMITED_API_URL, LIMITED_AUTH_MAX, LIMITED_WRITE_MAX } from '../support/env';
import { newCredentials, uuid } from '../support/ids';

const baseUrl = LIMITED_API_URL ?? '';
const limited = describe.skipIf(LIMITED_API_URL === null);

function expectRateLimited(response: ApiResponse, windowSeconds = 60): void {
  const error = expectError(response, 429, 'RATE_LIMITED');
  expect(error.message).toBe('Demasiados intentos. Espera un momento y vuelve a intentar.');
  const retryAfter = response.headers.get('retry-after');
  expect(retryAfter).toMatch(/^\d+$/);
  expect(Number(retryAfter)).toBeGreaterThanOrEqual(1);
  expect(Number(retryAfter)).toBeLessThanOrEqual(windowSeconds);
}

if (LIMITED_API_URL === null) {
  describe('rate limits', () => {
    it('needs the limited backend instance: run the suite with `pnpm test:api`', () => {
      throw new Error('DESPENSA_LIMITED_API_URL is not set, so the rate-limit tests cannot run.');
    });
  });
}

limited('rate limits', () => {
  const users: TestUser[] = [];

  it(`register: ${LIMITED_AUTH_MAX} requests pass, the next gets 429 + Retry-After`, async () => {
    // Two valid registrations and one rejected by validation: all three count.
    for (let index = 0; index < 2; index += 1) {
      const credentials = newCredentials('Lim');
      const response = await call<{ jwt: string; refreshToken: string; user: { id: number } }>(
        'POST',
        '/auth/local/register',
        { body: credentials, baseUrl },
      );
      expect(response.status).toBe(200);
      users.push({
        ...credentials,
        id: response.body.user.id,
        jwt: response.body.jwt,
        refreshToken: response.body.refreshToken,
      });
    }
    expectError(
      await call('POST', '/auth/local/register', { body: {}, baseUrl }),
      422,
      'VALIDATION_ERROR',
    );

    const blocked = await call('POST', '/auth/local/register', {
      body: newCredentials('Lim'),
      baseUrl,
    });
    expectRateLimited(blocked);
    // Still blocked, also for a request that would fail validation.
    expectRateLimited(await call('POST', '/auth/local/register', { body: {}, baseUrl }));
  });

  it('each route keeps its own count: login still answers after register is blocked', async () => {
    const user = users[0] as TestUser;
    // Wrong password three times…
    for (let attempt = 0; attempt < LIMITED_AUTH_MAX; attempt += 1) {
      const response = await call('POST', '/auth/local', {
        body: { identifier: user.username, password: 'no-es-la-clave' },
        baseUrl,
      });
      expectError(response, 401, 'UNAUTHENTICATED');
    }
    // …then even the right password is refused until the window resets.
    const blocked = await call('POST', '/auth/local', {
      body: { identifier: user.username, password: user.password },
      baseUrl,
    });
    expectRateLimited(blocked);
    expect(blocked.text).not.toContain('jwt');
  });

  it('the limit cannot be dodged by spoofing the client address or changing the path spelling', async () => {
    const user = users[0] as TestUser;
    const body = { identifier: user.username, password: user.password };
    const spoofed: Record<string, string>[] = [
      { 'X-Forwarded-For': '203.0.113.7' },
      { 'X-Real-IP': '203.0.113.8' },
      { Forwarded: 'for=203.0.113.9' },
    ];
    for (const headers of spoofed) {
      expectRateLimited(await call('POST', '/auth/local', { body, headers, baseUrl }));
    }
    for (const path of ['/auth/local/', '/auth/LOCAL', '/auth//local', '/auth/local?x=1']) {
      const response = await call('POST', path, { body, baseUrl });
      // Either the same counter (429) or not a route at all (404); never a session.
      expect([429, 404], `${path} -> ${response.status}`).toContain(response.status);
      expect(response.text).not.toContain('jwt');
    }
  });

  it('forgot-password and reset-password are limited too', async () => {
    for (const [path, body] of [
      ['/auth/forgot-password', { email: 'nadie@example.test' }],
      [
        '/auth/reset-password',
        { code: 'x', password: 'Nueva-clave-123', passwordConfirmation: 'Nueva-clave-123' },
      ],
    ] as const) {
      for (let attempt = 0; attempt < LIMITED_AUTH_MAX; attempt += 1) {
        const response = await call('POST', path, { body, baseUrl });
        expect(response.status, `${path} #${attempt + 1}`).not.toBe(429);
      }
      expectRateLimited(await call('POST', path, { body, baseUrl }));
    }
  });

  it('refresh, logout and reads have no limit of their own', async () => {
    const user = users[1] as TestUser;
    let refreshToken = user.refreshToken;
    let jwt = user.jwt;
    for (let attempt = 0; attempt < LIMITED_AUTH_MAX * 3; attempt += 1) {
      const response = await call<{ jwt: string; refreshToken: string }>('POST', '/auth/refresh', {
        body: { refreshToken },
        baseUrl,
      });
      expect(response.status).toBe(200);
      ({ jwt, refreshToken } = response.body);
    }
    for (let attempt = 0; attempt < LIMITED_WRITE_MAX * 3; attempt += 1) {
      expect((await call('GET', '/stores', { token: jwt, baseUrl })).status).toBe(200);
      expect((await call('GET', '/sync/changes', { token: jwt, baseUrl })).status).toBe(200);
    }
    users[1] = { ...user, jwt, refreshToken };
  });

  it(`synced writes: ${LIMITED_WRITE_MAX} per user pass (rejected ones count), then 429; another user is not affected`, async () => {
    const [first, second] = users as [TestUser, TestUser];
    const put = (token: string, name: string, uid = uuid()) =>
      call('PUT', `/stores/${uid}`, {
        token,
        opId: uuid(),
        body: { baseVersion: 0, data: { name } },
        baseUrl,
      });

    const uid = uuid();
    expect((await put(first.jwt, 'Uno', uid)).status).toBe(201);
    expect((await put(first.jwt, 'Dos')).status).toBe(201);
    expectError(await put(first.jwt, ''), 422, 'VALIDATION_ERROR');
    expectError(await put(first.jwt, 'uno'), 409, 'DUPLICATE');
    const removed = await call('DELETE', `/stores/${uid}`, {
      token: first.jwt,
      opId: uuid(),
      query: { baseVersion: 1 },
      baseUrl,
    });
    expect(removed.status).toBe(204);

    // Sixth write of the minute, PUT or DELETE.
    expectRateLimited(await put(first.jwt, 'Seis'));
    expectRateLimited(
      await call('DELETE', `/stores/${uuid()}`, {
        token: first.jwt,
        opId: uuid(),
        query: { baseVersion: 1 },
        baseUrl,
      }),
    );
    // Nothing was written by the blocked request.
    const stores = await call<{ data: { name: string }[] }>('GET', '/stores', {
      token: first.jwt,
      baseUrl,
    });
    expect(stores.body.data.map((store) => store.name)).toEqual(['Dos']);

    // The limit is per user.
    expect((await put(second.jwt, 'De otro usuario')).status).toBe(201);
  });

  it('an anonymous caller hammering a write route gets 401, never a 5xx', async () => {
    const statuses = new Set<number>();
    for (let attempt = 0; attempt < LIMITED_WRITE_MAX * 2; attempt += 1) {
      const response = await call('PUT', `/stores/${uuid()}`, {
        opId: uuid(),
        body: { baseVersion: 0, data: { name: 'x' } },
        baseUrl,
      });
      statuses.add(response.status);
    }
    expect([...statuses]).toEqual([401]);
  });

  // SEARCH_RATE_LIMIT_MAX=5 per minute on this instance (scripts/run.mjs).
  it('public search: 5 per user pass (rejected ones count), then 429; another user is not affected', async () => {
    const [first, second] = users as [TestUser, TestUser];
    const search = (token: string, query: Record<string, string> = {}) =>
      call('GET', '/recipes/public', { token, query, baseUrl });

    for (let attempt = 0; attempt < 4; attempt += 1) {
      expect((await search(first.jwt, { q: 'sopa' })).status).toBe(200);
    }
    expectError(await search(first.jwt, { page: '0' }), 422, 'VALIDATION_ERROR');
    expectRateLimited(await search(first.jwt));
    expect((await search(second.jwt)).status).toBe(200);
  });
});
