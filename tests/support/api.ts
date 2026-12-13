import { API_ERROR_CODES, IDEMPOTENCY_HEADER, type ApiErrorCode } from '@despensa/shared';
import { expect } from 'vitest';
import { API_URL } from './env';
import { newCredentials, uuid, type Credentials } from './ids';

export interface ApiResponse<T = unknown> {
  status: number;
  headers: Headers;
  /** Parsed JSON, or the raw text when the body is not JSON; null when empty. */
  body: T;
  text: string;
  /** Raw Set-Cookie headers. */
  cookies: string[];
}

export interface CallOptions {
  token?: string | null;
  body?: unknown;
  /** Sent verbatim instead of `body` (malformed JSON, oversized payloads). */
  rawBody?: string;
  headers?: Record<string, string>;
  query?: Record<string, string | number>;
  /** Idempotency-Key header. */
  opId?: string;
  /** Base URL of another instance (rate-limit tests). */
  baseUrl?: string;
}

export async function call<T = unknown>(
  method: string,
  path: string,
  options: CallOptions = {},
): Promise<ApiResponse<T>> {
  const headers: Record<string, string> = { Accept: 'application/json', ...options.headers };
  let body: string | undefined;
  if (options.rawBody !== undefined) {
    body = options.rawBody;
    headers['Content-Type'] ??= 'application/json';
  } else if (options.body !== undefined) {
    body = JSON.stringify(options.body);
    headers['Content-Type'] ??= 'application/json';
  }
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  if (options.opId) headers[IDEMPOTENCY_HEADER] = options.opId;

  const url = new URL(`${options.baseUrl ?? API_URL}${path}`);
  for (const [key, value] of Object.entries(options.query ?? {}))
    url.searchParams.set(key, String(value));

  const response = await fetch(url, { method, headers, body, redirect: 'manual' });
  const text = await response.text();
  let parsed: unknown = null;
  if (text !== '') {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = text;
    }
  }
  return {
    status: response.status,
    headers: response.headers,
    body: parsed as T,
    text,
    cookies: response.headers.getSetCookie(),
  };
}

export interface ErrorBody {
  error: { status: number; code: ApiErrorCode; message: string; details?: unknown };
}

export interface FieldDetail {
  path: string;
  message: string;
}

/**
 * Asserts the unified error format of API_SPECIFICATION §1: exact envelope,
 * documented code, Spanish message, no `data`, and `details` only where the
 * code calls for it. Returns the error for further checks.
 */
export function expectError(
  response: ApiResponse,
  status: number,
  code: ApiErrorCode,
): ErrorBody['error'] {
  expect(response.status, `HTTP status (body: ${response.text.slice(0, 300)})`).toBe(status);
  expect(response.headers.get('content-type') ?? '').toMatch(/application\/json/);
  const body = response.body as ErrorBody;
  expect(Object.keys(body)).toEqual(['error']);
  const { error } = body;
  expect(error.status).toBe(status);
  expect(API_ERROR_CODES).toContain(error.code);
  expect(error.code).toBe(code);
  expect(typeof error.message).toBe('string');
  expect(error.message.length).toBeGreaterThan(0);
  const allowed = ['status', 'code', 'message', 'details'];
  for (const key of Object.keys(error)) expect(allowed).toContain(key);

  if (code === 'VALIDATION_ERROR' || code === 'DUPLICATE' || code === 'REFERENCE_NOT_FOUND') {
    expect(Array.isArray(error.details), 'details must be an array of { path, message }').toBe(
      true,
    );
    for (const detail of error.details as FieldDetail[]) {
      // DUPLICATE of a custom ingredient or unit also names the caller's own record (§3).
      const keys = Object.keys(detail).filter(
        (key) => !(code === 'DUPLICATE' && key === 'existingUid'),
      );
      expect(keys.sort()).toEqual(['message', 'path']);
      expect(typeof detail.path).toBe('string');
      expect(detail.message.length).toBeGreaterThan(0);
    }
  } else if (code === 'VERSION_CONFLICT') {
    expect(Object.keys(error.details as object)).toEqual(['current']);
  } else {
    expect(error.details, `${code} must not carry details`).toBeUndefined();
  }
  // Internals must never leak into a message.
  expect(error.message).not.toMatch(/strapi|knex|postgres|select |stack|at \w+ \(/i);
  return error;
}

/** Paths of the field errors of a 422 / 409 DUPLICATE response. */
export function detailPaths(response: ApiResponse): string[] {
  const details = (response.body as ErrorBody).error.details;
  return Array.isArray(details)
    ? (details as FieldDetail[]).map((detail) => detail.path).sort()
    : [];
}

export interface SessionUser {
  id: number;
  username: string;
  email: string;
}

export interface TestUser extends Credentials {
  id: number;
  jwt: string;
  /** Body mode (Android): the refresh token travels in the body. */
  refreshToken: string;
}

/** Registers a brand-new account in body mode and returns its tokens. */
export async function createUser(prefix = 'qa', baseUrl?: string): Promise<TestUser> {
  const credentials = newCredentials(prefix);
  const response = await call<{ jwt: string; refreshToken: string; user: SessionUser }>(
    'POST',
    '/auth/local/register',
    { body: credentials, baseUrl },
  );
  if (response.status !== 200) {
    throw new Error(
      `Could not register ${credentials.username}: ${response.status} ${response.text}`,
    );
  }
  return {
    ...credentials,
    id: response.body.user.id,
    jwt: response.body.jwt,
    refreshToken: response.body.refreshToken,
  };
}

export async function login(
  identifier: string,
  password: string,
  headers?: Record<string, string>,
) {
  return call<{ jwt: string; refreshToken?: string; user: SessionUser }>('POST', '/auth/local', {
    body: { identifier, password },
    headers,
  });
}

export interface StoreRecord {
  uid: string;
  version: number;
  updatedAt: string;
  deletedAt: string | null;
  name: string;
  description: string | null;
}

export interface PutStoreOptions {
  uid?: string;
  opId?: string;
  baseVersion?: number;
  baseUrl?: string;
}

/** PUT /stores/:uid with fresh ids unless given. */
export async function putStore(
  token: string | null,
  data: unknown,
  options: PutStoreOptions = {},
): Promise<ApiResponse<{ data: StoreRecord }> & { uid: string; opId: string }> {
  const uid = options.uid ?? uuid();
  const opId = options.opId ?? uuid();
  const response = await call<{ data: StoreRecord }>('PUT', `/stores/${uid}`, {
    token,
    opId,
    body: { baseVersion: options.baseVersion ?? 0, data },
    baseUrl: options.baseUrl,
  });
  return { ...response, uid, opId };
}

/** Creates a store and fails loudly when the API does not answer 201. */
export async function createStore(
  token: string,
  name: string,
  description?: string | null,
): Promise<StoreRecord> {
  const response = await putStore(
    token,
    description === undefined ? { name } : { name, description },
  );
  if (response.status !== 201)
    throw new Error(`Could not create store "${name}": ${response.status} ${response.text}`);
  return response.body.data;
}

export async function deleteStore(
  token: string | null,
  uid: string,
  baseVersion: number | string | null,
  opId: string | null = uuid(),
) {
  return call('DELETE', `/stores/${uid}`, {
    token,
    ...(opId ? { opId } : {}),
    ...(baseVersion === null ? {} : { query: { baseVersion } }),
  });
}

export interface Change {
  entity: string;
  uid: string;
  changeSeq: number;
  version: number;
  deletedAt: string | null;
  /** A store in the Phase 1 tests; cast it for the other entities. */
  record: StoreRecord | null;
}

export interface ChangesPage {
  changes: Change[];
  nextCursor: number;
  hasMore: boolean;
}

export async function getChanges(
  token: string | null,
  query: Record<string, string | number> = {},
) {
  return call<{ data: ChangesPage }>('GET', '/sync/changes', { token, query });
}

/** Downloads the whole feed from `cursor`, page by page. */
export async function allChanges(
  token: string,
  limit = 200,
  cursor = 0,
): Promise<{ changes: Change[]; cursor: number; pages: number }> {
  const changes: Change[] = [];
  let pages = 0;
  for (;;) {
    const response = await getChanges(token, { cursor, limit });
    if (response.status !== 200) throw new Error(`feed -> ${response.status} ${response.text}`);
    pages += 1;
    changes.push(...response.body.data.changes);
    cursor = response.body.data.nextCursor;
    if (!response.body.data.hasMore) return { changes, cursor, pages };
    if (pages > 1000) throw new Error('The feed never ends');
  }
}

export async function listStores(token: string | null) {
  return call<{ data: StoreRecord[] }>('GET', '/stores', { token });
}

export async function lastSeq(token: string): Promise<number> {
  const response = await call<{ data: { lastSeq: number } }>('GET', '/sync/status', { token });
  return response.body.data.lastSeq;
}

/** `name=value` of the refresh cookie pair, ready for a Cookie header. */
export function cookieHeader(setCookies: string[]): string {
  return setCookies.map((cookie) => cookie.split(';')[0]).join('; ');
}

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
