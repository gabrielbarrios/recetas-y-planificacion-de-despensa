import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { requestPersistentStorage } from './persistence';
import { registerServiceWorker, shouldRegisterServiceWorker } from './service-worker';

type Handler = (event?: unknown) => void;

function emitter() {
  const handlers = new Map<string, Handler[]>();
  return {
    addEventListener: (type: string, handler: Handler) =>
      handlers.set(type, [...(handlers.get(type) ?? []), handler]),
    emit: (type: string) => {
      for (const handler of handlers.get(type) ?? []) handler();
    },
  };
}

function fakeWorker(state = 'installed') {
  return { ...emitter(), state, postMessage: vi.fn() };
}

function fakeRegistration() {
  return {
    ...emitter(),
    waiting: null as ReturnType<typeof fakeWorker> | null,
    installing: null as ReturnType<typeof fakeWorker> | null,
    update: vi.fn(async () => undefined),
  };
}

function installContainer(controller: object | null) {
  const registration = fakeRegistration();
  const container = {
    ...emitter(),
    controller,
    register: vi.fn(async () => registration),
  };
  Object.defineProperty(navigator, 'serviceWorker', { value: container, configurable: true });
  return { container, registration };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('registerServiceWorker', () => {
  beforeEach(() => {
    vi.stubEnv('NODE_ENV', 'production');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    Reflect.deleteProperty(navigator, 'serviceWorker');
    Reflect.deleteProperty(window, 'Capacitor');
  });

  it('is only for the deployed web app: not in development, not inside the Android shell', () => {
    installContainer(null);
    expect(shouldRegisterServiceWorker()).toBe(true);

    vi.stubEnv('NODE_ENV', 'development');
    expect(shouldRegisterServiceWorker()).toBe(false);

    vi.stubEnv('NODE_ENV', 'production');
    Object.assign(window, { Capacitor: { isNativePlatform: () => true } });
    expect(shouldRegisterServiceWorker()).toBe(false);
  });

  it('registers /sw.js for the whole origin, never from the HTTP cache', async () => {
    const { container } = installContainer(null);

    registerServiceWorker({ reload: vi.fn() });
    await settle();

    expect(container.register).toHaveBeenCalledWith('/sw.js', {
      scope: '/',
      updateViaCache: 'none',
    });
  });

  it('the first install neither offers an update nor reloads the page', async () => {
    const { container, registration } = installContainer(null);
    const reload = vi.fn();
    const onUpdate = vi.fn();

    registerServiceWorker({ reload }).onUpdateAvailable(onUpdate);
    await settle();
    const installing = fakeWorker('installing');
    registration.installing = installing;
    registration.emit('updatefound');
    installing.state = 'installed';
    installing.emit('statechange');
    // The first worker claims the page.
    container.emit('controllerchange');

    expect(onUpdate).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
  });

  it('offers a new build that is waiting; accepting activates it and reloads once', async () => {
    const { container, registration } = installContainer({});
    const reload = vi.fn();
    const onUpdate = vi.fn();
    const handle = registerServiceWorker({ reload });
    handle.onUpdateAvailable(onUpdate);
    await settle();

    const installing = fakeWorker('installing');
    registration.installing = installing;
    registration.emit('updatefound');
    expect(onUpdate).not.toHaveBeenCalled(); // still downloading
    installing.state = 'installed';
    installing.emit('statechange');

    expect(onUpdate).toHaveBeenCalledTimes(1);
    // The page keeps running the old build until the user accepts.
    expect(installing.postMessage).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();

    onUpdate.mock.calls[0]?.[0].apply();
    expect(installing.postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' });

    // The new worker takes control of this tab and of every other one.
    container.emit('controllerchange');
    container.emit('controllerchange');
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('a tab opened while an update was already waiting is told at once, also if it subscribes late', async () => {
    const { registration } = installContainer({});
    registration.waiting = fakeWorker();
    const handle = registerServiceWorker({ reload: vi.fn() });
    await settle();

    const onUpdate = vi.fn();
    handle.onUpdateAvailable(onUpdate);

    expect(onUpdate).toHaveBeenCalledTimes(1);
  });

  it('another tab accepting the update reloads this one too', async () => {
    const { container } = installContainer({});
    const reload = vi.fn();
    registerServiceWorker({ reload });
    await settle();

    container.emit('controllerchange');

    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('looks for a new build when the app comes back to the foreground', async () => {
    const { registration } = installContainer({});
    registerServiceWorker({ reload: vi.fn() });
    await settle();

    document.dispatchEvent(new Event('visibilitychange'));

    expect(registration.update).toHaveBeenCalledTimes(1);
  });

  it('without service worker support it does nothing and never throws', () => {
    expect(() => registerServiceWorker().onUpdateAvailable(vi.fn())()).not.toThrow();
  });
});

describe('requestPersistentStorage', () => {
  const setStorage = (storage: unknown) =>
    Object.defineProperty(navigator, 'storage', { value: storage, configurable: true });

  afterEach(() => {
    Reflect.deleteProperty(navigator, 'storage');
  });

  it('asks the browser to keep the local database, once', async () => {
    const persist = vi.fn(async () => true);
    setStorage({ persisted: async () => false, persist });

    expect(await requestPersistentStorage()).toBe(true);
    expect(persist).toHaveBeenCalledTimes(1);
  });

  it('does not ask again when it was already granted', async () => {
    const persist = vi.fn(async () => true);
    setStorage({ persisted: async () => true, persist });

    expect(await requestPersistentStorage()).toBe(true);
    expect(persist).not.toHaveBeenCalled();
  });

  it('is best effort: a refusal, an error or a browser without the API change nothing', async () => {
    setStorage({ persisted: async () => false, persist: async () => false });
    expect(await requestPersistentStorage()).toBe(false);

    setStorage({
      persisted: async () => {
        throw new Error('SecurityError');
      },
      persist: async () => true,
    });
    expect(await requestPersistentStorage()).toBe(false);

    setStorage(undefined);
    expect(await requestPersistentStorage()).toBe(false);
  });
});
