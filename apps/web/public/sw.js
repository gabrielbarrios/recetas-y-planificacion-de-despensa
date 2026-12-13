/*
 * Despensa service worker (web only; see src/platform/service-worker.ts).
 *
 * Precaches the whole static export so the app opens and reloads offline on
 * any route, with or without a query string. It never caches API responses:
 * data lives in the local database (docs/OFFLINE_STRATEGY.md §11).
 *
 * The two constants below are filled in by scripts/generate-sw.mjs after
 * `next build`. As committed, the worker precaches nothing.
 */

/* __PRECACHE_START__ */
const BUILD_ID = 'unbuilt';
const PRECACHE_URLS = [];
/* __PRECACHE_END__ */

const CACHE_PREFIX = 'despensa-precache-';
const CACHE_NAME = CACHE_PREFIX + BUILD_ID;
const NOT_FOUND_URL = '/404.html';
const INSTALL_BATCH = 8;

/** A redirected response cannot answer a navigation; rebuild it without the flag. */
async function cleanResponse(response) {
  if (!response.redirected) return response;
  const body = await response.blob();
  return new Response(body, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  });
}

async function precacheAll() {
  const cache = await caches.open(CACHE_NAME);
  for (let index = 0; index < PRECACHE_URLS.length; index += INSTALL_BATCH) {
    const batch = PRECACHE_URLS.slice(index, index + INSTALL_BATCH);
    await Promise.all(
      batch.map(async (url) => {
        // `reload` skips the HTTP cache: the worker must store this build's files.
        const response = await fetch(
          new Request(url, { cache: 'reload', credentials: 'same-origin' }),
        );
        if (!response.ok) throw new Error(`Precache failed for ${url}: ${response.status}`);
        await cache.put(url, await cleanResponse(response));
      }),
    );
  }
}

self.addEventListener('install', (event) => {
  // If any file fails, the install fails and the previous worker keeps serving
  // the previous, complete build. No skipWaiting here: a page running the old
  // build keeps its own files until the user accepts the update.
  event.waitUntil(precacheAll());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys();
      await Promise.all(
        names
          .filter((name) => name.startsWith(CACHE_PREFIX) && name !== CACHE_NAME)
          .map((name) => caches.delete(name)),
      );
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
});

/** `/recetas` and `/recetas/?id=1` are both the document stored as `/recetas/`. */
function documentKey(pathname) {
  if (pathname.endsWith('/')) return pathname;
  const lastSegment = pathname.slice(pathname.lastIndexOf('/') + 1);
  return lastSegment.includes('.') ? pathname : `${pathname}/`;
}

async function respondToNavigation(request, url) {
  const cache = await caches.open(CACHE_NAME);
  const cached = await cache.match(documentKey(url.pathname));
  if (cached) return cached;
  try {
    return await fetch(request);
  } catch (error) {
    const notFound = await cache.match(NOT_FOUND_URL);
    if (notFound) return new Response(notFound.body, { status: 404, headers: notFound.headers });
    throw error;
  }
}

async function respondToAsset(request, url) {
  const cache = await caches.open(CACHE_NAME);
  // Matching by path ignores cache-busting queries such as `?_rsc=`.
  const cached = await cache.match(url.pathname);
  return cached || fetch(request);
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  // Other origins (the API, uploads) are never intercepted and never cached.
  if (url.origin !== self.location.origin) return;

  event.respondWith(
    request.mode === 'navigate' ? respondToNavigation(request, url) : respondToAsset(request, url),
  );
});
