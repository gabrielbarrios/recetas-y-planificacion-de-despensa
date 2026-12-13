import { IDEMPOTENCY_HEADER } from '@despensa/shared';
import { refreshResponseSchema } from '@despensa/validation';
import type { RefreshTokenStorage, RunExclusive } from '@/platform';
import { ApiError, NetworkError, isApiError, toApiError } from './errors';

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export interface RequestOptions {
  query?: Record<string, string | number | undefined>;
  /** Sent as JSON. */
  body?: unknown;
  /** Sent as `multipart/form-data` (file uploads). Takes the place of `body`. */
  formData?: FormData;
  /** Send the access token (default). Public routes pass `false`. */
  auth?: boolean;
  /** opId of the queued operation; makes the write safe to repeat. */
  idempotencyKey?: string;
  /** Session routes: ask the API to keep the refresh token in its httpOnly cookie. */
  sessionRoute?: boolean;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export interface ApiClientOptions {
  /** API base including the `/api` prefix, without trailing slash. */
  baseUrl: string;
  refreshTokens: RefreshTokenStorage;
  /** Serializes token rotation across tabs. */
  runExclusive: RunExclusive;
  fetch?: typeof fetch;
  timeoutMs?: number;
  /** The server rejected the refresh token while the app was in use. */
  onSessionExpired?: () => void;
  /** Reports whether the server answered (true) or could not be reached (false). */
  onReachability?: (reachable: boolean) => void;
}

const REFRESH_COOKIE_HEADER = 'x-strapi-refresh-cookie';
const REFRESH_LOCK = 'despensa-auth-refresh';
const DEFAULT_TIMEOUT_MS = 15_000;

/**
 * Only door to the network (ARCHITECTURE §5). Speaks the API's JSON and error
 * format, attaches the access token, and renews it once when it expires.
 *
 * The access token lives in this object's memory and nowhere else (D-08).
 */
export class ApiClient {
  private accessToken: string | null = null;
  private refreshing: Promise<string> | null = null;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;

  constructor(private readonly options: ApiClientOptions) {
    this.fetchImpl = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  }

  setAccessToken(token: string | null): void {
    this.accessToken = token;
  }

  hasAccessToken(): boolean {
    return this.accessToken !== null;
  }

  /**
   * Sends a request and returns the parsed JSON body (`undefined` when the
   * response has none). Throws `ApiError` for HTTP errors and `NetworkError`
   * when there is no answer.
   */
  async request<T = unknown>(
    method: HttpMethod,
    path: string,
    options: RequestOptions = {},
  ): Promise<T> {
    if (options.auth === false) return this.send<T>(method, path, options, null);

    let token = this.accessToken ?? (await this.renewOrExpire());
    try {
      return await this.send<T>(method, path, options, token);
    } catch (error) {
      if (!isApiError(error) || error.status !== 401) throw error;
    }

    // The token expired. Another request may have renewed it already;
    // otherwise renew now. Either way the request is retried exactly once.
    if (this.accessToken === null || this.accessToken === token) {
      this.accessToken = null;
      token = await this.renewOrExpire();
    } else {
      token = this.accessToken;
    }
    try {
      return await this.send<T>(method, path, options, token);
    } catch (error) {
      if (isApiError(error) && error.status === 401) this.expire();
      throw error;
    }
  }

  /**
   * Gets a new access token from the refresh token. Concurrent callers share
   * one request (the refresh token rotates: a second request with the old one
   * would be rejected and end the session).
   */
  refreshSession(): Promise<string> {
    this.refreshing ??= this.options
      .runExclusive(REFRESH_LOCK, () => this.performRefresh())
      .finally(() => {
        this.refreshing = null;
      });
    return this.refreshing;
  }

  // ---------------------------------------------------------------------------

  private async renewOrExpire(): Promise<string> {
    try {
      return await this.refreshSession();
    } catch (error) {
      // 4xx: the refresh token is missing, expired or revoked.
      if (isApiError(error) && error.status >= 400 && error.status < 500 && error.status !== 429) {
        this.expire();
        throw new ApiError({ status: 401, code: 'UNAUTHENTICATED', message: error.message });
      }
      throw error;
    }
  }

  private expire(): void {
    this.accessToken = null;
    this.options.onSessionExpired?.();
  }

  private async performRefresh(): Promise<string> {
    const { refreshTokens } = this.options;
    let body: Record<string, string> = {};
    if (refreshTokens.mode === 'secure-storage') {
      const stored = await refreshTokens.load();
      if (!stored) {
        throw new ApiError({
          status: 401,
          code: 'UNAUTHENTICATED',
          message: 'No refresh token stored.',
        });
      }
      body = { refreshToken: stored };
    }

    const response = await this.send<unknown>(
      'POST',
      '/auth/refresh',
      { body, auth: false, sessionRoute: true },
      null,
    );
    const parsed = refreshResponseSchema.safeParse(response);
    if (!parsed.success) {
      throw new ApiError({
        status: 502,
        code: 'INTERNAL_ERROR',
        message: 'Unexpected refresh response.',
      });
    }
    if (parsed.data.refreshToken) await refreshTokens.save(parsed.data.refreshToken);
    this.accessToken = parsed.data.jwt;
    return parsed.data.jwt;
  }

  private buildUrl(path: string, query: RequestOptions['query']): string {
    const url = `${this.options.baseUrl.replace(/\/+$/, '')}${path}`;
    if (!query) return url;
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined) params.set(key, String(value));
    }
    const search = params.toString();
    return search ? `${url}?${search}` : url;
  }

  private async send<T>(
    method: HttpMethod,
    path: string,
    options: RequestOptions,
    token: string | null,
  ): Promise<T> {
    const headers: Record<string, string> = { Accept: 'application/json' };
    // For multipart the browser writes the header itself, boundary included.
    const sendsJson = options.body !== undefined && options.formData === undefined;
    if (sendsJson) headers['Content-Type'] = 'application/json';
    if (token) headers.Authorization = `Bearer ${token}`;
    if (options.idempotencyKey) headers[IDEMPOTENCY_HEADER] = options.idempotencyKey;
    if (options.sessionRoute && this.options.refreshTokens.mode === 'cookie') {
      headers[REFRESH_COOKIE_HEADER] = 'httpOnly';
    }

    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, options.timeoutMs ?? this.timeoutMs);
    const abortFromCaller = () => controller.abort();
    options.signal?.addEventListener('abort', abortFromCaller, { once: true });

    let response: Response;
    try {
      response = await this.fetchImpl(this.buildUrl(path, options.query), {
        method,
        headers,
        body: options.formData ?? (sendsJson ? JSON.stringify(options.body) : undefined),
        // The refresh cookie travels on session routes; harmless elsewhere.
        credentials: 'include',
        // A refresh rotates a one-time token: if a reload or navigation
        // cancelled the request after the server answered, the new cookie
        // would be lost and the session with it. keepalive lets it finish.
        keepalive: options.sessionRoute === true,
        signal: controller.signal,
      });
    } catch (cause) {
      if (options.signal?.aborted && !timedOut) throw cause;
      this.options.onReachability?.(false);
      throw new NetworkError(timedOut ? 'timeout' : 'unreachable', { cause });
    } finally {
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', abortFromCaller);
    }

    this.options.onReachability?.(true);
    // 304: the client's copy is current (GET /catalog?since=…). Not an error.
    if (response.status === 304) return undefined as T;
    if (!response.ok) throw await toApiError(response);
    if (response.status === 204) return undefined as T;

    const text = await response.text();
    if (text === '') return undefined as T;
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new ApiError({
        status: 502,
        code: 'INTERNAL_ERROR',
        message: 'The response is not valid JSON.',
      });
    }
  }
}
