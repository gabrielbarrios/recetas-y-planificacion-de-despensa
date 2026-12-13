import { describe, expect, it } from 'vitest';
import {
  call,
  cookieHeader,
  createUser,
  detailPaths,
  expectError,
  login,
  type SessionUser,
} from '../support/api';
import { WEB_URL } from '../support/env';
import { newCredentials, unique } from '../support/ids';
import { messagesTo, resetLinkOf, waitForMessage } from '../support/mailpit';

const COOKIE_MODE = { 'x-strapi-refresh-cookie': 'httpOnly' };
const REFRESH_COOKIE = 'strapi_up_refresh';

interface AuthBody {
  jwt: string;
  refreshToken?: string;
  user: SessionUser;
}

/** Decodes a JWT payload without verifying it (claims only). */
function claims(jwt: string): Record<string, unknown> {
  const payload = jwt.split('.')[1] ?? '';
  return JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as Record<string, unknown>;
}

function expectSessionUser(user: unknown, expected: { username: string; email: string }): void {
  // Exactly { id, username, email }: no provider, confirmed, blocked, role…
  expect(Object.keys(user as object).sort()).toEqual(['email', 'id', 'username']);
  expect(user).toMatchObject(expected);
  expect(Number.isInteger((user as SessionUser).id)).toBe(true);
}

describe('POST /auth/local/register', () => {
  it('creates the account and answers { jwt, refreshToken, user } in body mode', async () => {
    const credentials = newCredentials('Reg');
    const response = await call<AuthBody>('POST', '/auth/local/register', { body: credentials });

    expect(response.status).toBe(200);
    expect(Object.keys(response.body).sort()).toEqual(['jwt', 'refreshToken', 'user']);
    // The username keeps its spelling; the email is stored in lower case.
    expectSessionUser(response.body.user, {
      username: credentials.username,
      email: credentials.email.toLowerCase(),
    });
    expect(response.cookies).toEqual([]);

    const access = claims(response.body.jwt);
    expect(access.type).toBe('access');
    expect(String(access.userId)).toBe(String(response.body.user.id));
    expect(typeof access.sessionId).toBe('string');
    // 10 minutes (API_SPECIFICATION §2).
    expect(Number(access.exp) - Number(access.iat)).toBe(600);
  });

  it('keeps the refresh token out of the body in cookie mode', async () => {
    const response = await call<AuthBody>('POST', '/auth/local/register', {
      body: newCredentials(),
      headers: COOKIE_MODE,
    });

    expect(response.status).toBe(200);
    expect(Object.keys(response.body).sort()).toEqual(['jwt', 'user']);
    const cookie = response.cookies.find((item) => item.startsWith(`${REFRESH_COOKIE}=`)) ?? '';
    expect(cookie).toMatch(/httponly/i);
    expect(cookie).toMatch(/samesite=lax/i);
    expect(cookie).toMatch(/path=\//i);
    // About 30 days.
    const expires = /expires=([^;]+)/i.exec(cookie)?.[1];
    const days = (Date.parse(expires ?? '') - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(29);
    expect(days).toBeLessThan(31);
    expect(response.cookies.some((item) => item.startsWith(`${REFRESH_COOKIE}.sig=`))).toBe(true);
  });

  it('trims the username and email and lower-cases the email', async () => {
    const id = unique();
    const response = await call<AuthBody>('POST', '/auth/local/register', {
      body: {
        username: `  Trim_${id} `,
        email: `  Trim.${id}@Example.TEST `,
        password: 'secreto-123',
      },
    });
    expect(response.status).toBe(200);
    expectSessionUser(response.body.user, {
      username: `Trim_${id}`,
      email: `trim.${id}@example.test`,
    });
  });

  it('ignores fields that are not part of the contract (role, confirmed, blocked, id…)', async () => {
    const credentials = newCredentials();
    const response = await call<AuthBody>('POST', '/auth/local/register', {
      body: { ...credentials, role: 1, confirmed: false, blocked: true, provider: 'github', id: 1 },
    });
    expect(response.status).toBe(200);
    expectSessionUser(response.body.user, {
      username: credentials.username,
      email: credentials.email,
    });
    expect(response.body.user.id).not.toBe(1);
    // `blocked: true` was not applied: the account can sign in.
    expect((await login(credentials.username, credentials.password)).status).toBe(200);
  });

  const valid = () => newCredentials();
  const invalidCases: Array<
    [string, (c: ReturnType<typeof valid>) => Record<string, unknown>, string[]]
  > = [
    ['username shorter than 3', (c) => ({ ...c, username: 'ab' }), ['username']],
    ['username longer than 30', (c) => ({ ...c, username: 'a'.repeat(31) }), ['username']],
    ['username with a space', (c) => ({ ...c, username: 'con espacio' }), ['username']],
    ['username with an accent', (c) => ({ ...c, username: 'ñandú' }), ['username']],
    ['username with @', (c) => ({ ...c, username: 'a@b' }), ['username']],
    ['username missing', ({ email, password }) => ({ email, password }), ['username']],
    ['username not a string', (c) => ({ ...c, username: 12345 }), ['username']],
    ['email without @', (c) => ({ ...c, email: 'nope' }), ['email']],
    ['email without TLD', (c) => ({ ...c, email: 'a@b' }), ['email']],
    ['email longer than 254', (c) => ({ ...c, email: `${'x'.repeat(250)}@e.co` }), ['email']],
    ['email missing', ({ username, password }) => ({ username, password }), ['email']],
    ['password shorter than 8', (c) => ({ ...c, password: '1234567' }), ['password']],
    ['password longer than 72 bytes', (c) => ({ ...c, password: 'a'.repeat(73) }), ['password']],
    ['password missing', ({ username, email }) => ({ username, email }), ['password']],
    ['password not a string', (c) => ({ ...c, password: { $ne: null } }), ['password']],
    [
      'everything invalid',
      () => ({ username: 'ab', email: 'x', password: '1' }),
      ['email', 'password', 'username'],
    ],
    ['empty object', () => ({}), ['email', 'password', 'username']],
  ];

  it.each(invalidCases)('422 with the field path: %s', async (_label, build, paths) => {
    const response = await call('POST', '/auth/local/register', { body: build(valid()) });
    expectError(response, 422, 'VALIDATION_ERROR');
    expect(detailPaths(response)).toEqual(paths);
  });

  it('409 DUPLICATE with path username, ignoring case', async () => {
    const user = await createUser('Dup');
    const response = await call('POST', '/auth/local/register', {
      body: { ...newCredentials(), username: user.username.toUpperCase() },
    });
    expectError(response, 409, 'DUPLICATE');
    expect(detailPaths(response)).toEqual(['username']);
  });

  it('409 DUPLICATE with path email, ignoring case', async () => {
    const user = await createUser('Dup');
    const response = await call('POST', '/auth/local/register', {
      body: { ...newCredentials(), email: user.email.toUpperCase() },
    });
    expectError(response, 409, 'DUPLICATE');
    expect(detailPaths(response)).toEqual(['email']);
  });

  it('409 DUPLICATE with both paths when username and email are taken', async () => {
    const user = await createUser('Dup');
    const response = await call('POST', '/auth/local/register', {
      body: { username: user.username, email: user.email, password: 'otra-clave-123' },
    });
    expectError(response, 409, 'DUPLICATE');
    expect(detailPaths(response)).toEqual(['email', 'username']);
  });

  it('simultaneous registrations of the same username create exactly one account', async () => {
    const credentials = newCredentials('Race');
    const attempts = await Promise.all(
      Array.from({ length: 6 }, (_, index) =>
        call('POST', '/auth/local/register', {
          body: { ...credentials, email: `race${index}.${credentials.email}` },
        }),
      ),
    );
    expect(attempts.filter((attempt) => attempt.status === 200)).toHaveLength(1);
    for (const attempt of attempts.filter((item) => item.status !== 200)) {
      // Rejected because of the username, whatever the code (see BUG-008 below).
      expect([409, 422]).toContain(attempt.status);
      expect(detailPaths(attempt)).toEqual(['username']);
    }
    expect((await login(credentials.username, credentials.password)).status).toBe(200);
  });

  // BUG-008: when two registrations race past the pre-check, the loser is
  // sometimes answered by Strapi's own uniqueness validation: 422
  // VALIDATION_ERROR "Dato inválido." instead of 409 DUPLICATE. The race is
  // not deterministic, so it is tried several times.
  it('BUG-008: a registration that loses the race always gets 409 DUPLICATE', async () => {
    const unexpected: string[] = [];
    for (let round = 0; round < 30; round += 1) {
      const credentials = newCredentials('Race');
      const attempts = await Promise.all(
        Array.from({ length: 6 }, (_, index) =>
          call('POST', '/auth/local/register', {
            body: { ...credentials, email: `race${index}.${credentials.email}` },
          }),
        ),
      );
      for (const attempt of attempts) {
        if (attempt.status !== 200 && attempt.status !== 409)
          unexpected.push(`${attempt.status} ${attempt.text}`);
      }
    }
    expect(unexpected).toEqual([]);
  });
});

describe('password boundaries (72 bytes in UTF-8)', () => {
  const cases: Array<[string, string, boolean]> = [
    ['72 ASCII characters', 'a'.repeat(72), true],
    ['73 ASCII characters', 'a'.repeat(73), false],
    ['36 × ñ (72 bytes)', 'ñ'.repeat(36), true],
    ['36 × ñ + 1 (73 bytes)', `${'ñ'.repeat(36)}a`, false],
    ['18 emoji (72 bytes)', '😀'.repeat(18), true],
    ['18 emoji + 1 (73 bytes)', `${'😀'.repeat(18)}a`, false],
    ['8 characters with accents', 'ñandú-áé', true],
  ];

  it.each(cases)('%s', async (_label, password, accepted) => {
    const credentials = { ...newCredentials('Pw'), password };
    const response = await call('POST', '/auth/local/register', { body: credentials });
    if (!accepted) {
      expectError(response, 422, 'VALIDATION_ERROR');
      expect(detailPaths(response)).toEqual(['password']);
      return;
    }
    expect(response.status).toBe(200);
    // The whole password counts: the same one signs in, a different last character does not.
    expect((await login(credentials.username, password)).status).toBe(200);
    const altered = `${[...password].slice(0, -1).join('')}Z`;
    expectError(await login(credentials.username, altered), 401, 'UNAUTHENTICATED');
  });

  // BUG-001: a lone UTF-16 surrogate in the password sends bcryptjs into a
  // loop that blocks the server for seconds and ends in a 500.
  it('BUG-001: login with a malformed (lone surrogate) password answers 401, not 500', async () => {
    const user = await createUser('Sur');
    const response = await call('POST', '/auth/local', {
      rawBody: `{"identifier":${JSON.stringify(user.username)},"password":"abcdefgh\\ud83d"}`,
    });
    expect(response.status).not.toBe(500);
    expectError(response, 401, 'UNAUTHENTICATED');
  });

  it('BUG-001: registering with a malformed (lone surrogate) password answers 422, not 500', async () => {
    const credentials = newCredentials('Sur');
    const response = await call('POST', '/auth/local/register', {
      rawBody: `{"username":"${credentials.username}","email":"${credentials.email}","password":"abcdefgh\\ud83d"}`,
    });
    expect(response.status).not.toBe(500);
    expectError(response, 422, 'VALIDATION_ERROR');
  });
});

describe('POST /auth/local', () => {
  it('signs in by username, by email and ignoring case', async () => {
    const user = await createUser('Login');
    for (const identifier of [
      user.username,
      user.username.toUpperCase(),
      user.username.toLowerCase(),
      user.email,
      user.email.toUpperCase(),
      `  ${user.username}  `,
    ]) {
      const response = await login(identifier, user.password);
      expect(response.status, identifier).toBe(200);
      expect(Object.keys(response.body).sort()).toEqual(['jwt', 'refreshToken', 'user']);
      expectSessionUser(response.body.user, { username: user.username, email: user.email });
    }
  });

  it('cookie mode: sets the httpOnly cookie and omits refreshToken from the body', async () => {
    const user = await createUser();
    const response = await login(user.username, user.password, COOKIE_MODE);
    expect(response.status).toBe(200);
    expect(Object.keys(response.body).sort()).toEqual(['jwt', 'user']);
    expect(response.cookies.find((item) => item.startsWith(`${REFRESH_COOKIE}=`))).toMatch(
      /httponly/i,
    );
  });

  it('answers the same generic 401 for a wrong password and for an unknown account', async () => {
    const user = await createUser();
    const wrongPassword = await login(user.username, 'no-es-la-clave');
    const wrongByEmail = await login(user.email, 'no-es-la-clave');
    const unknownUser = await login(`nadie_${unique()}`, 'no-es-la-clave');
    const unknownEmail = await login(`nadie.${unique()}@example.test`, 'no-es-la-clave');

    for (const response of [wrongPassword, wrongByEmail, unknownUser, unknownEmail]) {
      const error = expectError(response, 401, 'UNAUTHENTICATED');
      expect(error.message).toBe('Usuario o contraseña incorrectos');
      expect(response.cookies).toEqual([]);
    }
    expect(wrongPassword.body).toEqual(unknownUser.body);
  });

  it('does not accept a password that only differs in case or surrounding spaces', async () => {
    const user = await createUser();
    expectError(await login(user.username, user.password.toUpperCase()), 401, 'UNAUTHENTICATED');
    expectError(await login(user.username, ` ${user.password}`), 401, 'UNAUTHENTICATED');
  });

  it.each([
    ['empty object', {}, ['identifier', 'password']],
    ['empty strings', { identifier: '', password: '' }, ['identifier', 'password']],
    ['whitespace identifier', { identifier: '   ', password: 'x' }, ['identifier']],
    [
      'operators instead of strings',
      { identifier: { $ne: null }, password: { $ne: null } },
      ['identifier', 'password'],
    ],
    [
      'password longer than 128',
      { identifier: 'someone', password: 'a'.repeat(129) },
      ['password'],
    ],
  ])('422 for an invalid body: %s', async (_label, body, paths) => {
    const response = await call('POST', '/auth/local', { body });
    expectError(response, 422, 'VALIDATION_ERROR');
    expect(detailPaths(response)).toEqual(paths);
  });

  it('ignores a stale or garbage Authorization header (public route)', async () => {
    const user = await createUser();
    const response = await call('POST', '/auth/local', {
      body: { identifier: user.username, password: user.password },
      headers: { Authorization: 'Bearer not.a.token' },
    });
    expect(response.status).toBe(200);
  });
});

describe('GET /users/me', () => {
  it('returns exactly { id, username, email }, whatever the query asks for', async () => {
    const user = await createUser('Me');
    for (const path of [
      '/users/me',
      '/users/me?populate=*',
      '/users/me?populate[role]=*&fields=password',
    ]) {
      const response = await call('GET', path, { token: user.jwt });
      expect(response.status).toBe(200);
      expect(response.body).toEqual({ id: user.id, username: user.username, email: user.email });
    }
  });

  it('401 without a token, with a tampered token and with a refresh token used as access token', async () => {
    const user = await createUser();
    const [header, payload, signature] = user.jwt.split('.') as [string, string, string];
    const forgedPayload = Buffer.from(
      JSON.stringify({ ...claims(user.jwt), userId: '1' }),
      'utf8',
    ).toString('base64url');
    const unsigned = `${Buffer.from('{"alg":"none","typ":"JWT"}').toString('base64url')}.${payload}.`;

    const attempts: Array<[string, Record<string, string>]> = [
      ['no header', {}],
      ['empty bearer', { Authorization: 'Bearer ' }],
      ['garbage', { Authorization: 'Bearer abc.def.ghi' }],
      [
        'broken signature',
        { Authorization: `Bearer ${header}.${payload}.${signature.slice(0, -2)}xx` },
      ],
      [
        'payload swapped, old signature',
        { Authorization: `Bearer ${header}.${forgedPayload}.${signature}` },
      ],
      ['alg none', { Authorization: `Bearer ${unsigned}` }],
      ['refresh token as access token', { Authorization: `Bearer ${user.refreshToken}` }],
      [
        'basic scheme',
        {
          Authorization: `Basic ${Buffer.from(`${user.username}:${user.password}`).toString('base64')}`,
        },
      ],
    ];
    for (const [label, headers] of attempts) {
      const response = await call('GET', '/users/me', { headers });
      expect(response.status, label).toBe(401);
      expectError(response, 401, 'UNAUTHENTICATED');
    }
  });
});

describe('POST /auth/refresh', () => {
  it('body mode: rotates the refresh token and rejects the rotated one', async () => {
    const user = await createUser('Rot');
    const first = await call<{ jwt: string; refreshToken: string }>('POST', '/auth/refresh', {
      body: { refreshToken: user.refreshToken },
    });
    expect(first.status).toBe(200);
    expect(Object.keys(first.body).sort()).toEqual(['jwt', 'refreshToken']);
    expect(first.body.refreshToken).not.toBe(user.refreshToken);
    expect(claims(first.body.jwt).type).toBe('access');
    expect((await call('GET', '/users/me', { token: first.body.jwt })).status).toBe(200);

    // Reuse of the rotated token.
    expectError(
      await call('POST', '/auth/refresh', { body: { refreshToken: user.refreshToken } }),
      401,
      'UNAUTHENTICATED',
    );

    // The chain continues with the new one.
    const second = await call<{ jwt: string; refreshToken: string }>('POST', '/auth/refresh', {
      body: { refreshToken: first.body.refreshToken },
    });
    expect(second.status).toBe(200);
  });

  it('cookie mode: reads and rotates the cookie, never puts the token in the body', async () => {
    const credentials = newCredentials('Cookie');
    const registered = await call<AuthBody>('POST', '/auth/local/register', {
      body: credentials,
      headers: COOKIE_MODE,
    });
    const cookie = cookieHeader(registered.cookies);

    const refreshed = await call<{ jwt: string }>('POST', '/auth/refresh', {
      body: {},
      headers: { ...COOKIE_MODE, Cookie: cookie },
    });
    expect(refreshed.status).toBe(200);
    expect(Object.keys(refreshed.body)).toEqual(['jwt']);
    const rotated = cookieHeader(refreshed.cookies);
    expect(rotated).toContain(`${REFRESH_COOKIE}=`);
    expect(rotated).not.toBe(cookie);

    expectError(
      await call('POST', '/auth/refresh', {
        body: {},
        headers: { ...COOKIE_MODE, Cookie: cookie },
      }),
      401,
      'UNAUTHENTICATED',
    );
    expect(
      (
        await call('POST', '/auth/refresh', {
          body: {},
          headers: { ...COOKIE_MODE, Cookie: rotated },
        })
      ).status,
    ).toBe(200);
  });

  it('401 without any token, with garbage and with an access token in place of the refresh token', async () => {
    const user = await createUser();
    for (const body of [
      {},
      { refreshToken: '' },
      { refreshToken: 'abc.def.ghi' },
      { refreshToken: user.jwt },
      { refreshToken: 12 },
    ]) {
      expectError(await call('POST', '/auth/refresh', { body }), 401, 'UNAUTHENTICATED');
    }
    expectError(
      await call('POST', '/auth/refresh', {
        body: {},
        headers: {
          ...COOKIE_MODE,
          Cookie: `${REFRESH_COOKIE}=abc.def.ghi; ${REFRESH_COOKIE}.sig=zzz`,
        },
      }),
      401,
      'UNAUTHENTICATED',
    );
  });

  it('works while the client still sends an expired or garbage access token', async () => {
    const user = await createUser();
    const response = await call('POST', '/auth/refresh', {
      body: { refreshToken: user.refreshToken },
      headers: { Authorization: 'Bearer expired.or.garbage' },
    });
    expect(response.status).toBe(200);
  });

  // BUG-007: rotation is not atomic. Sent at the same time, the same refresh
  // token is accepted several times and each caller gets a working session.
  it('BUG-007: simultaneous refreshes with the same token: only one wins', async () => {
    const user = await createUser();
    const attempts = await Promise.all(
      Array.from({ length: 5 }, () =>
        call('POST', '/auth/refresh', { body: { refreshToken: user.refreshToken } }),
      ),
    );
    expect(attempts.every((attempt) => attempt.status === 200 || attempt.status === 401)).toBe(
      true,
    );
    expect(attempts.filter((attempt) => attempt.status === 200)).toHaveLength(1);
  });
});

describe('POST /auth/logout', () => {
  it('requires a session', async () => {
    expectError(await call('POST', '/auth/logout', { body: {} }), 401, 'UNAUTHENTICATED');
  });

  it('body mode: revokes the session, so its refresh token stops working', async () => {
    const user = await createUser('Out');
    const response = await call('POST', '/auth/logout', {
      token: user.jwt,
      body: { refreshToken: user.refreshToken },
    });
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ ok: true });
    expectError(
      await call('POST', '/auth/refresh', { body: { refreshToken: user.refreshToken } }),
      401,
      'UNAUTHENTICATED',
    );
  });

  it('cookie mode: clears the cookie and the old cookie cannot refresh', async () => {
    const user = await createUser();
    const signedIn = await login(user.username, user.password, COOKIE_MODE);
    const cookie = cookieHeader(signedIn.cookies);

    const response = await call('POST', '/auth/logout', {
      token: signedIn.body.jwt,
      body: {},
      headers: { ...COOKIE_MODE, Cookie: cookie },
    });
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ ok: true });
    const cleared = response.cookies.find((item) => item.startsWith(`${REFRESH_COOKIE}=`)) ?? '';
    expect(cleared).toMatch(new RegExp(`^${REFRESH_COOKIE}=;`));
    expect(cleared).toMatch(/expires=Thu, 01 Jan 1970/i);

    expectError(
      await call('POST', '/auth/refresh', {
        body: {},
        headers: { ...COOKIE_MODE, Cookie: cookie },
      }),
      401,
      'UNAUTHENTICATED',
    );
  });

  it('only ends the session it was called with: another device stays signed in', async () => {
    const user = await createUser();
    const deviceA = await login(user.username, user.password);
    const deviceB = await login(user.username, user.password);
    await call('POST', '/auth/logout', {
      token: deviceA.body.jwt,
      body: { refreshToken: deviceA.body.refreshToken },
    });
    expect(
      (await call('POST', '/auth/refresh', { body: { refreshToken: deviceB.body.refreshToken } }))
        .status,
    ).toBe(200);
  });

  // BUG-002: the session is revoked for refresh, but the access token of that
  // session keeps opening every route until it expires (up to 10 minutes).
  it('BUG-002: the access token of a logged-out session is rejected', async () => {
    const user = await createUser('Out');
    await call('POST', '/auth/logout', {
      token: user.jwt,
      body: { refreshToken: user.refreshToken },
    });

    const me = await call('GET', '/users/me', { token: user.jwt });
    const stores = await call('GET', '/stores', { token: user.jwt });
    expect([me.status, stores.status]).toEqual([401, 401]);
  });
});

describe('password recovery', () => {
  it('forgot → email → reset → old password rejected, new accepted, code is single-use', async () => {
    const user = await createUser('Rec');
    const before = await login(user.username, user.password);

    // Upper-case address: emails are matched ignoring case.
    const forgot = await call('POST', '/auth/forgot-password', {
      body: { email: user.email.toUpperCase() },
    });
    expect(forgot.status).toBe(200);
    expect(forgot.body).toEqual({ ok: true });

    const message = await waitForMessage(user.email);
    expect(message.Subject).toBe('Restablece tu contraseña de Despensa');
    expect(message.To.map((to) => to.Address)).toEqual([user.email]);
    expect(message.Text).toContain(`Hola, ${user.username}:`);
    expect(message.HTML).toContain('lang="es-MX"');
    const link = resetLinkOf(message);
    expect(`${link.origin}${link.pathname}`).toBe(`${WEB_URL}/restablecer/`);
    const code = link.searchParams.get('code') ?? '';
    expect(code.length).toBeGreaterThanOrEqual(64);
    // The HTML part carries the same link.
    expect(message.HTML).toContain(link.toString().replace(/&/g, '&amp;'));

    const newPassword = 'Nueva-clave-456ñ';
    const reset = await call<AuthBody>('POST', '/auth/reset-password', {
      body: { code, password: newPassword, passwordConfirmation: newPassword },
    });
    expect(reset.status).toBe(200);
    expect(Object.keys(reset.body).sort()).toEqual(['jwt', 'refreshToken', 'user']);
    expectSessionUser(reset.body.user, { username: user.username, email: user.email });

    expectError(await login(user.username, user.password), 401, 'UNAUTHENTICATED');
    expect((await login(user.username, newPassword)).status).toBe(200);

    // Every refresh token issued before the reset is gone.
    for (const token of [user.refreshToken, before.body.refreshToken]) {
      expectError(
        await call('POST', '/auth/refresh', { body: { refreshToken: token } }),
        401,
        'UNAUTHENTICATED',
      );
    }

    // The code cannot be used twice.
    const reuse = await call('POST', '/auth/reset-password', {
      body: { code, password: 'Otra-clave-789', passwordConfirmation: 'Otra-clave-789' },
    });
    expectError(reuse, 422, 'VALIDATION_ERROR');
    expect(detailPaths(reuse)).toEqual(['code']);
    expect((await login(user.username, newPassword)).status).toBe(200);
  });

  it('cookie mode: reset answers with the cookie and without refreshToken in the body', async () => {
    const user = await createUser('Rec');
    await call('POST', '/auth/forgot-password', { body: { email: user.email } });
    const code = resetLinkOf(await waitForMessage(user.email)).searchParams.get('code');
    const reset = await call<AuthBody>('POST', '/auth/reset-password', {
      body: { code, password: 'Nueva-clave-456', passwordConfirmation: 'Nueva-clave-456' },
      headers: COOKIE_MODE,
    });
    expect(reset.status).toBe(200);
    expect(Object.keys(reset.body).sort()).toEqual(['jwt', 'user']);
    expect(reset.cookies.some((item) => item.startsWith(`${REFRESH_COOKIE}=`))).toBe(true);
  });

  it('asking again invalidates the previous link', async () => {
    const user = await createUser('Rec');
    await call('POST', '/auth/forgot-password', { body: { email: user.email } });
    const firstCode = resetLinkOf(await waitForMessage(user.email, 1)).searchParams.get('code');
    await call('POST', '/auth/forgot-password', { body: { email: user.email } });
    const secondCode = resetLinkOf(await waitForMessage(user.email, 2)).searchParams.get('code');
    expect(secondCode).not.toBe(firstCode);

    const stale = await call('POST', '/auth/reset-password', {
      body: {
        code: firstCode,
        password: 'Nueva-clave-456',
        passwordConfirmation: 'Nueva-clave-456',
      },
    });
    expectError(stale, 422, 'VALIDATION_ERROR');
    expect(detailPaths(stale)).toEqual(['code']);
    const fresh = await call('POST', '/auth/reset-password', {
      body: {
        code: secondCode,
        password: 'Nueva-clave-456',
        passwordConfirmation: 'Nueva-clave-456',
      },
    });
    expect(fresh.status).toBe(200);
  });

  it('answers exactly the same for an address without an account, and sends nothing', async () => {
    const user = await createUser('Rec');
    const unknownEmail = `nadie.${unique()}@example.test`;

    const known = await call('POST', '/auth/forgot-password', { body: { email: user.email } });
    const unknown = await call('POST', '/auth/forgot-password', { body: { email: unknownEmail } });
    expect(unknown.status).toBe(known.status);
    expect(unknown.body).toEqual(known.body);
    expect(unknown.body).toEqual({ ok: true });

    await waitForMessage(user.email);
    // The known address got its message; give the other one the same time.
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(await messagesTo(unknownEmail)).toEqual([]);
  });

  it('422 for an invalid email, a wrong code, a short password and a mismatched confirmation', async () => {
    const invalidEmail = await call('POST', '/auth/forgot-password', {
      body: { email: 'no-es-correo' },
    });
    expectError(invalidEmail, 422, 'VALIDATION_ERROR');
    expect(detailPaths(invalidEmail)).toEqual(['email']);

    const wrongCode = await call('POST', '/auth/reset-password', {
      body: {
        code: 'f'.repeat(128),
        password: 'Nueva-clave-456',
        passwordConfirmation: 'Nueva-clave-456',
      },
    });
    expectError(wrongCode, 422, 'VALIDATION_ERROR');
    expect(detailPaths(wrongCode)).toEqual(['code']);

    const short = await call('POST', '/auth/reset-password', {
      body: { code: 'x', password: 'corta', passwordConfirmation: 'corta' },
    });
    expectError(short, 422, 'VALIDATION_ERROR');
    expect(detailPaths(short)).toEqual(['password']);

    const mismatch = await call('POST', '/auth/reset-password', {
      body: { code: 'x', password: 'Nueva-clave-456', passwordConfirmation: 'Nueva-clave-457' },
    });
    expectError(mismatch, 422, 'VALIDATION_ERROR');
    expect(detailPaths(mismatch)).toEqual(['passwordConfirmation']);

    const empty = await call('POST', '/auth/reset-password', { body: {} });
    expectError(empty, 422, 'VALIDATION_ERROR');
    expect(detailPaths(empty)).toEqual(['code', 'password', 'passwordConfirmation']);
  });

  it('a reset code is not accepted as an operator object or for another account', async () => {
    const victim = await createUser('Vic');
    await call('POST', '/auth/forgot-password', { body: { email: victim.email } });
    await waitForMessage(victim.email);

    for (const code of [{ $ne: null }, { $contains: 'a' }, ['a'], true, null]) {
      const response = await call('POST', '/auth/reset-password', {
        body: { code, password: 'Hackeada-123', passwordConfirmation: 'Hackeada-123' },
      });
      expectError(response, 422, 'VALIDATION_ERROR');
    }
    expect((await login(victim.username, victim.password)).status).toBe(200);
  });
});

describe('POST /auth/change-password', () => {
  it('requires a session', async () => {
    const response = await call('POST', '/auth/change-password', {
      body: {
        currentPassword: 'x',
        password: 'Nueva-clave-456',
        passwordConfirmation: 'Nueva-clave-456',
      },
    });
    expectError(response, 401, 'UNAUTHENTICATED');
  });

  it('changes the password, answers a new session and revokes the previous refresh tokens', async () => {
    const user = await createUser('Chg');
    const wrong = await call('POST', '/auth/change-password', {
      token: user.jwt,
      body: {
        currentPassword: 'no-es',
        password: 'Nueva-clave-456',
        passwordConfirmation: 'Nueva-clave-456',
      },
    });
    expectError(wrong, 422, 'VALIDATION_ERROR');
    expect(detailPaths(wrong)).toEqual(['currentPassword']);

    const same = await call('POST', '/auth/change-password', {
      token: user.jwt,
      body: {
        currentPassword: user.password,
        password: user.password,
        passwordConfirmation: user.password,
      },
    });
    expectError(same, 422, 'VALIDATION_ERROR');
    expect(detailPaths(same)).toEqual(['password']);

    const changed = await call<AuthBody>('POST', '/auth/change-password', {
      token: user.jwt,
      body: {
        currentPassword: user.password,
        password: 'Nueva-clave-456',
        passwordConfirmation: 'Nueva-clave-456',
      },
    });
    expect(changed.status).toBe(200);
    expect(Object.keys(changed.body).sort()).toEqual(['jwt', 'refreshToken', 'user']);
    expectSessionUser(changed.body.user, { username: user.username, email: user.email });

    expectError(await login(user.username, user.password), 401, 'UNAUTHENTICATED');
    expect((await login(user.username, 'Nueva-clave-456')).status).toBe(200);
    expectError(
      await call('POST', '/auth/refresh', { body: { refreshToken: user.refreshToken } }),
      401,
      'UNAUTHENTICATED',
    );
  });
});
