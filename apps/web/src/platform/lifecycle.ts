/** Foreground/background state of the app (tab visibility on web). */
export interface AppLifecycle {
  isForeground(): boolean;
  subscribe(listener: (foreground: boolean) => void): () => void;
}

export function createWebLifecycle(): AppLifecycle {
  const isForeground = () =>
    typeof document === 'undefined' || document.visibilityState === 'visible';
  return {
    isForeground,
    subscribe(listener) {
      if (typeof document === 'undefined') return () => undefined;
      const handle = () => listener(isForeground());
      document.addEventListener('visibilitychange', handle);
      return () => document.removeEventListener('visibilitychange', handle);
    },
  };
}
