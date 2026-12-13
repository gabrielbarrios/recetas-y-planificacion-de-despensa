import { beforeAll, describe, expect, it } from 'vitest';
import { call, createUser, expectError, type TestUser } from '../support/api';
import { API_ORIGIN, WEB_URL } from '../support/env';
import { uuid } from '../support/ids';

let user: TestUser;

beforeAll(async () => {
  user = await createUser('Err');
});

const validBody = () => ({ baseVersion: 0, data: { name: `Tienda ${uuid()}` } });

describe('unified error format (API_SPECIFICATION §1)', () => {
  it.each([
    ['GET', '/no-existe'],
    ['GET', ''],
    ['POST', '/no/existe/tampoco'],
    ['GET', '/stores/../admin'],
  ])('unknown route %s %s → 404 NOT_FOUND, with or without a session', async (method, path) => {
    expectError(await call(method, path), 404, 'NOT_FOUND');
    expectError(await call(method, path, { token: user.jwt }), 404, 'NOT_FOUND');
  });

  it('a path that cannot be decoded → 400 BAD_REQUEST in the same format', async () => {
    expectError(await call('GET', '/%00'), 400, 'BAD_REQUEST');
    expectError(await call('GET', '/stores/%E0%A4%A', { token: user.jwt }), 400, 'BAD_REQUEST');
  });

  it.each([
    ['POST', '/stores'],
    ['PATCH', `/stores/${uuid()}`],
    ['GET', `/stores/${uuid()}`],
    ['DELETE', '/stores'],
    ['POST', '/sync/changes'],
    ['PUT', '/sync/status'],
    ['GET', '/auth/local'],
    ['GET', '/auth/logout'],
    ['DELETE', '/users/me'],
    ['PUT', '/users/me'],
  ])('known path with an undocumented method %s %s → 404 NOT_FOUND', async (method, path) => {
    const response = await call(method, path, {
      token: user.jwt,
      body: method === 'GET' ? undefined : {},
    });
    expectError(response, 404, 'NOT_FOUND');
  });

  it('malformed JSON → 400 BAD_REQUEST', async () => {
    for (const rawBody of ['{"baseVersion":0,', '{name: 1}', '{"a":1}}', '\u0000']) {
      const response = await call('PUT', `/stores/${uuid()}`, {
        token: user.jwt,
        opId: uuid(),
        rawBody,
      });
      expectError(response, 400, 'BAD_REQUEST');
    }
    // Also on public routes, before any validation.
    expectError(
      await call('POST', '/auth/local', { rawBody: '{"identifier":' }),
      400,
      'BAD_REQUEST',
    );
  });

  it('JSON that is not an object (null, string) → 400 BAD_REQUEST', async () => {
    for (const rawBody of ['null', '"texto"', '42']) {
      expectError(await call('POST', '/auth/local/register', { rawBody }), 400, 'BAD_REQUEST');
    }
  });

  it('body larger than 1 MB → 413 BAD_REQUEST, and nothing is written', async () => {
    const uid = uuid();
    const rawBody = JSON.stringify({
      baseVersion: 0,
      data: { name: 'Grande', description: 'x'.repeat(1_100_000) },
    });
    const response = await call('PUT', `/stores/${uid}`, {
      token: user.jwt,
      opId: uuid(),
      rawBody,
    });
    const error = expectError(response, 413, 'BAD_REQUEST');
    expect(error.message).toBe('La petición es demasiado grande.');

    // Just under the limit goes through to validation (422: description too long).
    const under = JSON.stringify({
      baseVersion: 0,
      data: { name: 'Casi', description: 'x'.repeat(900_000) },
    });
    expectError(
      await call('PUT', `/stores/${uid}`, { token: user.jwt, opId: uuid(), rawBody: under }),
      422,
      'VALIDATION_ERROR',
    );
  });

  it('missing Idempotency-Key → 400 BAD_REQUEST on PUT and DELETE', async () => {
    const put = await call('PUT', `/stores/${uuid()}`, { token: user.jwt, body: validBody() });
    expect(expectError(put, 400, 'BAD_REQUEST').message).toContain('Idempotency-Key');
    const remove = await call('DELETE', `/stores/${uuid()}`, {
      token: user.jwt,
      query: { baseVersion: 1 },
    });
    expectError(remove, 400, 'BAD_REQUEST');
  });

  it.each(['abc', '123', `${uuid()}x`, uuid().replace(/-/g, ''), `{${uuid()}}`, ' '])(
    'Idempotency-Key that is not a UUID (%j) → 400 BAD_REQUEST and nothing is created',
    async (opId) => {
      const uid = uuid();
      const response = await call('PUT', `/stores/${uid}`, {
        token: user.jwt,
        body: validBody(),
        headers: { 'Idempotency-Key': opId },
      });
      expectError(response, 400, 'BAD_REQUEST');
      // The uid is still free.
      const created = await call('PUT', `/stores/${uid}`, {
        token: user.jwt,
        opId: uuid(),
        body: validBody(),
      });
      expect(created.status).toBe(201);
    },
  );

  it('a :uid that is not a UUID → 404 NOT_FOUND', async () => {
    for (const uid of ['1', 'abc', `${uuid()}0`, 'null', '%27%20OR%201=1--']) {
      expectError(
        await call('PUT', `/stores/${uid}`, { token: user.jwt, opId: uuid(), body: validBody() }),
        404,
        'NOT_FOUND',
      );
      expectError(
        await call('DELETE', `/stores/${uid}`, {
          token: user.jwt,
          opId: uuid(),
          query: { baseVersion: 1 },
        }),
        404,
        'NOT_FOUND',
      );
    }
  });

  it('a body that is not JSON (form, text, none) → 422 with baseVersion and data', async () => {
    const attempts: Array<[string | undefined, Record<string, string>]> = [
      ['name=x&baseVersion=0', { 'Content-Type': 'application/x-www-form-urlencoded' }],
      ['hola', { 'Content-Type': 'text/plain' }],
      [undefined, {}],
    ];
    for (const [rawBody, headers] of attempts) {
      const response = await call('PUT', `/stores/${uuid()}`, {
        token: user.jwt,
        opId: uuid(),
        rawBody,
        headers,
      });
      expectError(response, 422, 'VALIDATION_ERROR');
    }
  });

  it('401 answers never reveal whether the route or the record exists', async () => {
    const existing = await call('PUT', `/stores/${uuid()}`, { opId: uuid(), body: validBody() });
    const malformedUid = await call('PUT', '/stores/abc', { opId: uuid(), body: validBody() });
    const withoutKey = await call('PUT', `/stores/${uuid()}`, { body: {} });
    for (const response of [existing, malformedUid, withoutKey])
      expectError(response, 401, 'UNAUTHENTICATED');
    expect(existing.body).toEqual(malformedUid.body);
  });
});

describe('CORS', () => {
  it('answers the preflight of the web origin with credentials and the documented headers', async () => {
    const response = await call('OPTIONS', '/stores', {
      headers: {
        Origin: WEB_URL,
        'Access-Control-Request-Method': 'PUT',
        'Access-Control-Request-Headers':
          'authorization,content-type,idempotency-key,x-strapi-refresh-cookie',
      },
    });
    expect(response.status).toBe(204);
    expect(response.headers.get('access-control-allow-origin')).toBe(WEB_URL);
    expect(response.headers.get('access-control-allow-credentials')).toBe('true');
    const allowed = (response.headers.get('access-control-allow-headers') ?? '').toLowerCase();
    for (const header of [
      'authorization',
      'content-type',
      'accept',
      'idempotency-key',
      'x-strapi-refresh-cookie',
    ]) {
      expect(allowed).toContain(header);
    }
  });

  it('exposes Retry-After to the web origin', async () => {
    const response = await call('GET', '/stores', {
      token: user.jwt,
      headers: { Origin: WEB_URL },
    });
    expect(response.headers.get('access-control-allow-origin')).toBe(WEB_URL);
    expect(response.headers.get('access-control-expose-headers') ?? '').toMatch(/retry-after/i);
  });

  it('gives no CORS permission to another origin', async () => {
    for (const origin of [
      'http://evil.test',
      'http://localhost:9999',
      'null',
      `${WEB_URL}.evil.test`,
    ]) {
      const preflight = await call('OPTIONS', '/stores', {
        headers: { Origin: origin, 'Access-Control-Request-Method': 'GET' },
      });
      expect(preflight.headers.get('access-control-allow-origin')).toBeNull();
      const actual = await call('GET', '/stores', { token: user.jwt, headers: { Origin: origin } });
      expect(actual.headers.get('access-control-allow-origin')).toBeNull();
      expect(actual.headers.get('access-control-allow-credentials')).toBeNull();
    }
  });
});

describe('response headers', () => {
  it('does not advertise the framework and forbids framing', async () => {
    const response = await call('GET', '/stores', { token: user.jwt });
    expect(response.headers.get('x-powered-by')).toBeNull();
    expect(response.headers.get('x-frame-options')).toMatch(/deny/i);
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
  });

  it('answers the health check outside /api', async () => {
    const response = await fetch(`${API_ORIGIN}/_health`);
    expect(response.status).toBe(204);
  });
});
