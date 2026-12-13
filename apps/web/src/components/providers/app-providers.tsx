'use client';

import { useEffect, type ReactNode } from 'react';
import { I18nProvider } from 'react-aria-components';
import { ToastRegion, showToast } from '@/components/ui';
import { useSessionManager } from '@/data';
import { registerServiceWorker, requestPersistentStorage } from '@/platform';

/** Client-side wiring shared by every screen: locale, session bootstrap, toasts and app updates. */
export function AppProviders({ children }: { children: ReactNode }) {
  const session = useSessionManager();

  useEffect(() => {
    void session.bootstrap();
  }, [session]);

  useEffect(() => {
    // No-op in development and inside the Android shell (see platform/service-worker).
    const worker = registerServiceWorker();
    let dismiss: (() => void) | null = null;
    const unsubscribe = worker.onUpdateAvailable((update) => {
      dismiss?.();
      dismiss = showToast(
        {
          variant: 'info',
          message: 'Hay una versión nueva de Despensa.',
          action: { label: 'Actualizar', onAction: () => update.apply() },
        },
        { persistent: true },
      );
    });
    void requestPersistentStorage();
    return () => {
      unsubscribe();
      dismiss?.();
    };
  }, []);

  return (
    <I18nProvider locale="es-MX">
      {children}
      <ToastRegion />
    </I18nProvider>
  );
}
