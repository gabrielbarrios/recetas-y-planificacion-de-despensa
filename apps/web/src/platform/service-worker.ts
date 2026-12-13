import { isNativeApp } from './runtime';

const SERVICE_WORKER_URL = '/sw.js';

export interface AppUpdate {
  /** Activates the downloaded build and reloads the page into it. */
  apply(): void;
}

export interface ServiceWorkerHandle {
  /** Calls `listener` when a new build is downloaded and waiting. */
  onUpdateAvailable(listener: (update: AppUpdate) => void): () => void;
}

/** The worker is for the deployed web app only: not in development, not inside the APK. */
export function shouldRegisterServiceWorker(): boolean {
  return (
    typeof window !== 'undefined' &&
    process.env.NODE_ENV === 'production' &&
    'serviceWorker' in navigator &&
    !isNativeApp()
  );
}

/**
 * Registers the precaching worker (public/sw.js, completed by
 * scripts/generate-sw.mjs after `next build`).
 *
 * Update policy: a new worker never takes over a page that is running the
 * previous build. It waits; the app offers the update and, when accepted, the
 * worker activates and every open tab reloads into the new build (each tab
 * gets `controllerchange`), so no tab is left running old code against the
 * new files. `reload` is injectable for tests.
 */
export function registerServiceWorker(options: { reload?: () => void } = {}): ServiceWorkerHandle {
  const reload = options.reload ?? (() => window.location.reload());
  const listeners = new Set<(update: AppUpdate) => void>();
  let pending: AppUpdate | null = null;

  const handle: ServiceWorkerHandle = {
    onUpdateAvailable(listener) {
      listeners.add(listener);
      if (pending) listener(pending);
      return () => listeners.delete(listener);
    },
  };
  if (!shouldRegisterServiceWorker()) return handle;

  const container = navigator.serviceWorker;
  // Whether this page was already controlled by a worker when it loaded. The
  // first worker claiming an uncontrolled page must not trigger a reload.
  const hadController = container.controller !== null;
  let reloading = false;

  container.addEventListener('controllerchange', () => {
    if (!hadController || reloading) return;
    reloading = true;
    reload();
  });

  const announce = (worker: ServiceWorker) => {
    pending = { apply: () => worker.postMessage({ type: 'SKIP_WAITING' }) };
    for (const listener of listeners) listener(pending);
  };

  const watch = (registration: ServiceWorkerRegistration) => {
    if (registration.waiting && container.controller) announce(registration.waiting);
    registration.addEventListener('updatefound', () => {
      const installing = registration.installing;
      if (!installing) return;
      installing.addEventListener('statechange', () => {
        if (installing.state === 'installed' && container.controller) announce(installing);
      });
    });
  };

  const register = () => {
    container
      .register(SERVICE_WORKER_URL, { scope: '/', updateViaCache: 'none' })
      .then((registration) => {
        watch(registration);
        // Long-lived tabs: look for a new build whenever the app comes back to the foreground.
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible')
            void registration.update().catch(() => undefined);
        });
      })
      .catch(() => {
        // Without a worker the app still works online; nothing to report to the user.
      });
  };

  if (document.readyState === 'complete') register();
  else window.addEventListener('load', register, { once: true });
  return handle;
}
