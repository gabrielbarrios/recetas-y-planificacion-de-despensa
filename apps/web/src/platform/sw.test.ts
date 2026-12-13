// @vitest-environment node
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The hand-written worker (public/sw.js) run against in-memory stand-ins of
 * the service worker globals. The precache list is injected between the same
 * markers scripts/generate-sw.mjs fills in after `next build`.
 */

const ORIGIN = 'https://despensa.test';
const SOURCE = readFileSync(path.resolve(import.meta.dirname, '../../public/sw.js'), 'utf8');

type Listener = (event: never) => void;

class FakeCache {
  readonly entries = new Map<string, Response>();

  async put(key: string | Request, response: Response): Promise<void> {
    this.entries.set(typeof key === 'string' ? key : new URL(key.url).pathname, response);
  }

  async match(key: string | Request): Promise<Response | undefined> {
    const found = this.entries.get(typeof key === 'string' ? key : new URL(key.url).pathname);
    return found?.clone();
  }
}

class FakeCacheStorage {
  readonly caches = new Map<string, FakeCache>();

  async open(name: string): Promise<FakeCache> {
    let cache = this.caches.get(name);
    if (!cache) {
      cache = new FakeCache();
      this.caches.set(name, cache);
    }
    return cache;
  }

  async keys(): Promise<string[]> {
    return [...this.caches.keys()];
  }

  async delete(name: string): Promise<boolean> {
    return this.caches.delete(name);
  }
}

function loadWorker(buildId: string, urls: string[]) {
  const start = SOURCE.indexOf('/* __PRECACHE_START__ */');
  const end = SOURCE.indexOf('/* __PRECACHE_END__ */');
  if (start === -1 || end === -1) throw new Error('sw.js lost its precache markers');
  const source =
    SOURCE.slice(0, start) +
    `const BUILD_ID = ${JSON.stringify(buildId)};\nconst PRECACHE_URLS = ${JSON.stringify(urls)};\n` +
    SOURCE.slice(end);

  const listeners = new Map<string, Listener>();
  const storage = new FakeCacheStorage();
  const network = vi.fn<(request: Request) => Promise<Response>>();
  const self = {
    location: { origin: ORIGIN },
    addEventListener: (type: string, listener: Listener) => listeners.set(type, listener),
    skipWaiting: vi.fn(),
    clients: { claim: vi.fn(async () => undefined) },
  };
  // Relative URLs of the worker resolve against its own origin.
  const fetchFromWorker = (input: Request | string) =>
    network(input instanceof Request ? input : new Request(new URL(input, ORIGIN)));
  class WorkerRequest extends Request {
    constructor(input: string | Request, init?: RequestInit) {
      super(typeof input === 'string' ? new URL(input, ORIGIN) : input, init);
    }
  }
  new Function('self', 'caches', 'fetch', 'Request', source)(
    self,
    storage,
    fetchFromWorker,
    WorkerRequest,
  );

  /** Dispatches an extendable event and waits for what it was told to wait for. */
  const lifecycle = async (type: 'install' | 'activate') => {
    let pending: Promise<unknown> = Promise.resolve();
    listeners.get(type)?.({
      waitUntil: (promise: Promise<unknown>) => (pending = promise),
    } as never);
    await pending;
  };

  /** Dispatches a fetch event; null when the worker leaves the request alone. */
  const request = (
    url: string,
    init: { method?: string; mode?: string } = {},
  ): Promise<Response> | null => {
    let answer: Promise<Response> | null = null;
    const target = new Request(new URL(url, ORIGIN), { method: init.method ?? 'GET' });
    Object.defineProperty(target, 'mode', { value: init.mode ?? 'no-cors' });
    listeners.get('fetch')?.({
      request: target,
      respondWith: (response: Promise<Response>) => (answer = response),
    } as never);
    return answer;
  };

  const message = (data: unknown) => listeners.get('message')?.({ data } as never);

  return { self, storage, network, lifecycle, request, message };
}

const page = (name: string) =>
  new Response(`<html>${name}</html>`, { headers: { 'Content-Type': 'text/html' } });

describe('service worker', () => {
  const URLS = ['/', '/recetas/', '/recetas/ver/', '/404.html', '/_next/static/app.js'];
  let worker: ReturnType<typeof loadWorker>;

  beforeEach(async () => {
    worker = loadWorker('build-2', URLS);
    worker.network.mockImplementation(async (request) => page(new URL(request.url).pathname));
  });

  describe('install', () => {
    it('precaches every file of the export, skipping the HTTP cache', async () => {
      await worker.lifecycle('install');

      const cache = await worker.storage.open('despensa-precache-build-2');
      expect([...cache.entries.keys()].sort()).toEqual([...URLS].sort());
      expect(worker.network).toHaveBeenCalledTimes(URLS.length);
      expect(worker.network.mock.calls.every(([request]) => request.cache === 'reload')).toBe(true);
    });

    it('does not take over the pages of the previous build on its own', async () => {
      await worker.lifecycle('install');
      expect(worker.self.skipWaiting).not.toHaveBeenCalled();

      worker.message({ type: 'SOMETHING_ELSE' });
      expect(worker.self.skipWaiting).not.toHaveBeenCalled();

      // Only when the user accepts the update.
      worker.message({ type: 'SKIP_WAITING' });
      expect(worker.self.skipWaiting).toHaveBeenCalledTimes(1);
    });

    it('fails as a whole when one file cannot be downloaded, so a half build never serves', async () => {
      worker.network.mockImplementation(async (request) =>
        request.url.endsWith('/recetas/ver/') ? new Response('', { status: 500 }) : page('ok'),
      );

      await expect(worker.lifecycle('install')).rejects.toThrow(/Precache failed/);
    });

    it('stores a redirected answer as a plain one, so it can answer a navigation', async () => {
      worker.network.mockImplementation(async () => {
        const response = page('redirected');
        Object.defineProperty(response, 'redirected', { value: true });
        return response;
      });

      await worker.lifecycle('install');

      const cache = await worker.storage.open('despensa-precache-build-2');
      const stored = cache.entries.get('/recetas/');
      expect(stored?.redirected).toBe(false);
      expect(await stored?.clone().text()).toBe('<html>redirected</html>');
    });
  });

  describe('activate', () => {
    it('removes the caches of older builds, keeps everything else and claims the open pages', async () => {
      await worker.storage.open('despensa-precache-build-1');
      await worker.storage.open('some-other-cache');
      await worker.lifecycle('install');

      await worker.lifecycle('activate');

      expect(await worker.storage.keys()).toEqual([
        'some-other-cache',
        'despensa-precache-build-2',
      ]);
      expect(worker.self.clients.claim).toHaveBeenCalledTimes(1);
    });
  });

  describe('fetch', () => {
    beforeEach(async () => {
      await worker.lifecycle('install');
      await worker.lifecycle('activate');
      worker.network.mockReset();
      // Offline from here on.
      worker.network.mockRejectedValue(new TypeError('Failed to fetch'));
    });

    it('opens any exported route offline, with or without query string or final slash', async () => {
      for (const url of [
        '/',
        '/recetas/',
        '/recetas',
        '/recetas/ver/?id=abc',
        '/recetas/ver?id=abc',
      ]) {
        const response = await worker.request(url, { mode: 'navigate' });
        expect(response?.status, url).toBe(200);
      }
      expect(
        await (await worker.request('/recetas/ver/?id=abc', { mode: 'navigate' }))?.text(),
      ).toBe('<html>/recetas/ver/</html>');
      expect(worker.network).not.toHaveBeenCalled();
    });

    it('answers a route that does not exist with the exported 404 page while offline', async () => {
      const response = await worker.request('/no-existe/', { mode: 'navigate' });

      expect(response?.status).toBe(404);
      expect(await response?.text()).toBe('<html>/404.html</html>');
    });

    it('asks the network for a route it does not know while online', async () => {
      worker.network.mockResolvedValue(page('from the network'));

      const response = await worker.request('/nueva-ruta/', { mode: 'navigate' });

      expect(await response?.text()).toBe('<html>from the network</html>');
    });

    it('serves precached assets ignoring cache-busting queries', async () => {
      const response = await worker.request('/_next/static/app.js?_rsc=1x2y');

      expect(await response?.text()).toBe('<html>/_next/static/app.js</html>');
      expect(worker.network).not.toHaveBeenCalled();
    });

    it('lets an asset it does not have go to the network', async () => {
      worker.network.mockResolvedValue(new Response('fresh'));

      expect(await (await worker.request('/icons/otro.png'))?.text()).toBe('fresh');
    });

    it('never touches the API, uploads on another origin or anything that is not a GET', async () => {
      expect(worker.request('https://api.despensa.test/api/sync/changes?cursor=0')).toBeNull();
      expect(worker.request('https://api.despensa.test/uploads/foto.webp')).toBeNull();
      expect(worker.request('/recetas/', { method: 'POST' })).toBeNull();
      expect(worker.network).not.toHaveBeenCalled();
    });
  });

  it('as committed (before the build fills it in) precaches nothing and still installs', async () => {
    const unbuilt = new Function('self', 'caches', 'fetch', 'Request', SOURCE);
    const listeners = new Map<string, Listener>();
    const storage = new FakeCacheStorage();
    unbuilt(
      {
        location: { origin: ORIGIN },
        addEventListener: (type: string, listener: Listener) => listeners.set(type, listener),
      },
      storage,
      vi.fn(),
      Request,
    );
    let pending: Promise<unknown> = Promise.resolve();
    listeners.get('install')?.({
      waitUntil: (promise: Promise<unknown>) => (pending = promise),
    } as never);
    await pending;

    expect((await storage.open('despensa-precache-unbuilt')).entries.size).toBe(0);
  });
});
