'use client';

import { useState } from 'react';
import { Label, ProgressBar } from 'react-aria-components';
import { Alert, Button, plural } from '@/components/ui';
import { useSessionManager, type DownloadProgress } from '@/data';

export interface InitialDownloadProps {
  username: string;
  progress: DownloadProgress;
  error: 'network' | 'server' | null;
}

/**
 * First download after signing in (OFFLINE_STRATEGY §5): the app does not open
 * until the account's data is on the device, and says how it is going.
 */
export function InitialDownload({ username, progress, error }: InitialDownloadProps) {
  const session = useSessionManager();
  const [isLeaving, setLeaving] = useState(false);
  const percent = progress.fraction === null ? null : Math.round(progress.fraction * 100);

  return (
    <main className="mx-auto flex min-h-dvh max-w-120 flex-col justify-center gap-6 px-4 py-10">
      <div>
        <p className="text-xs font-semibold tracking-[0.06em] text-fg-muted uppercase">
          Hola, {username}
        </p>
        <h1 tabIndex={-1} className="mt-1 text-2xl text-fg md:text-3xl">
          Preparando tu despensa
        </h1>
        <p className="mt-2 text-base text-fg-muted">
          Estamos guardando tus recetas y planes en este dispositivo para que los tengas también sin
          conexión.
        </p>
      </div>

      {error ? (
        <Alert
          variant="error"
          title="No pudimos descargar tus datos"
          actions={
            <>
              <Button size="sm" variant="secondary" onPress={() => void session.download()}>
                Reintentar
              </Button>
              <Button
                size="sm"
                variant="ghost"
                isLoading={isLeaving}
                loadingLabel="Cerrando sesión…"
                onPress={() => {
                  setLeaving(true);
                  void session.signOut().finally(() => setLeaving(false));
                }}
              >
                Cerrar sesión
              </Button>
            </>
          }
        >
          {error === 'network'
            ? 'Revisa tu conexión a internet e inténtalo de nuevo.'
            : 'Algo salió mal de nuestro lado. Inténtalo de nuevo en un momento.'}
        </Alert>
      ) : (
        <ProgressBar
          value={percent ?? 0}
          isIndeterminate={percent === null}
          className="flex flex-col gap-2"
        >
          {({ percentage, isIndeterminate }) => (
            <>
              <div className="flex items-baseline justify-between gap-3 text-sm">
                <Label className="font-medium text-fg">Descargando tus datos…</Label>
                <span className="text-fg-muted tabular-nums">
                  {isIndeterminate
                    ? plural(progress.applied, 'elemento', 'elementos')
                    : `${Math.round(percentage ?? 0)} %`}
                </span>
              </div>
              <div className="h-2 overflow-hidden rounded-full bg-neutral-200">
                <div
                  className={
                    isIndeterminate
                      ? 'h-full w-1/3 animate-pulse rounded-full bg-primary'
                      : 'h-full rounded-full bg-primary transition-[width] duration-(--duration-base)'
                  }
                  style={isIndeterminate ? undefined : { width: `${percentage ?? 0}%` }}
                />
              </div>
            </>
          )}
        </ProgressBar>
      )}
    </main>
  );
}
