'use client';

import { LogOut, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import {
  Alert,
  Button,
  ButtonLink,
  ConfirmDialog,
  formatSyncTime,
  plural,
  showToast,
} from '@/components/ui';
import { useSessionManager, useSyncStatus, useWorkspace } from '@/data';
import { PageHeader } from '../shell/page-header';
import { StoresSection } from './stores-section';
import { SyncProblemsList } from './sync-problems-list';

const SECTION = 'rounded-lg border border-line bg-surface p-4 shadow-xs md:p-5';
const ROW = 'flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-2';

/** Cuenta (USER_FLOWS §8): who is signed in, sync state, the user's stores and sign-out. */
export function AccountScreen() {
  const { user, sync } = useWorkspace();
  const status = useSyncStatus();
  const session = useSessionManager();

  const [isSyncing, setSyncing] = useState(false);
  const [syncProblem, setSyncProblem] = useState<string | null>(null);
  const [isChecking, setChecking] = useState(false);
  /** Unsent changes found right before asking; null while the dialog is closed. */
  const [atRisk, setAtRisk] = useState<number | null>(null);
  /** What "Sincronizar primero" ended in, to say it inside the dialog. */
  const [syncFirst, setSyncFirst] = useState<'sent' | 'still-pending' | null>(null);

  const syncNow = async (retryFailed: boolean) => {
    setSyncing(true);
    setSyncProblem(null);
    const result = await (retryFailed ? sync.retryFailed() : sync.requestSync());
    setSyncing(false);
    if (result.outcome === 'completed') {
      if (result.failed === 0 && result.conflicts === 0) {
        showToast({ variant: 'success', message: 'Todo está sincronizado' });
      }
      return;
    }
    setSyncProblem(
      result.reason === 'network'
        ? 'No hay conexión. Tus cambios siguen guardados en este dispositivo y se enviarán cuando vuelva.'
        : 'No pudimos sincronizar. Tus cambios siguen guardados en este dispositivo; inténtalo de nuevo en un momento.',
    );
  };

  // Sign-out, step 1 (OFFLINE_STRATEGY §9): try to send what is queued, then
  // ask with the exact number of changes that would be lost.
  const askToSignOut = async () => {
    setChecking(true);
    setSyncFirst(null);
    try {
      setAtRisk(await session.countChangesAtRisk());
    } finally {
      setChecking(false);
    }
  };

  // "Sincronizar primero": one more attempt from the warning. The dialog stays
  // open and says how it went; with nothing left it becomes the plain question.
  const syncBeforeSignOut = async () => {
    const left = await session.countChangesAtRisk();
    setAtRisk(left);
    setSyncFirst(left === 0 ? 'sent' : 'still-pending');
  };

  const losesChanges = atRisk !== null && atRisk > 0;
  // Changes the server refused and conflicts do not go out by trying again.
  const needsReview = status.failed + status.conflicts;

  return (
    <>
      <PageHeader title="Cuenta" />

      <div className="mt-6 flex max-w-180 flex-col gap-8 md:gap-10">
        <section aria-labelledby="cuenta-datos">
          <h2 id="cuenta-datos" className="text-xl text-fg">
            Tu cuenta
          </h2>
          <dl className={`mt-3 divide-y divide-line ${SECTION}`}>
            <div className={ROW}>
              <dt className="text-sm text-fg-muted">Nombre de usuario</dt>
              <dd className="font-medium break-all text-fg">{user.username}</dd>
            </div>
            <div className={ROW}>
              <dt className="text-sm text-fg-muted">Correo</dt>
              <dd className="font-medium break-all text-fg">{user.email}</dd>
            </div>
          </dl>
        </section>

        <section aria-labelledby="cuenta-sincronizacion">
          <h2 id="cuenta-sincronizacion" className="text-xl text-fg">
            Sincronización
          </h2>
          <div className={`mt-3 flex flex-col gap-4 ${SECTION}`}>
            <dl className="divide-y divide-line tabular-nums">
              <div className={ROW}>
                <dt className="text-sm text-fg-muted">Última sincronización</dt>
                <dd className="font-medium text-fg">
                  {status.lastSyncedAt ? (
                    <time dateTime={status.lastSyncedAt}>
                      {formatSyncTime(status.lastSyncedAt)}
                    </time>
                  ) : (
                    'Todavía no'
                  )}
                </dd>
              </div>
              <div className={ROW}>
                <dt className="text-sm text-fg-muted">Cambios pendientes de enviar</dt>
                <dd className="font-medium text-fg">{status.pending}</dd>
              </div>
              <div className={ROW}>
                <dt className="text-sm text-fg-muted">Cambios que no se pudieron enviar</dt>
                <dd className="font-medium text-fg">{status.failed}</dd>
              </div>
              <div className={ROW}>
                <dt className="text-sm text-fg-muted">Conflictos por resolver</dt>
                <dd className="font-medium text-fg">{status.conflicts}</dd>
              </div>
            </dl>

            {!status.online ? (
              <Alert variant="info" announce="none" title="Sin conexión">
                Puedes seguir usando Despensa. Tus cambios se guardan aquí y se enviarán después.
              </Alert>
            ) : null}
            {status.failed > 0 ? (
              <Alert
                variant="error"
                announce="none"
                title={
                  status.failed === 1
                    ? '1 cambio no se pudo enviar'
                    : `${status.failed} cambios no se pudieron enviar`
                }
                actions={
                  <Button
                    size="sm"
                    variant="secondary"
                    isDisabled={isSyncing}
                    onPress={() => void syncNow(true)}
                  >
                    Reintentar envío
                  </Button>
                }
              >
                Siguen guardados en este dispositivo.
              </Alert>
            ) : null}
            {status.conflicts > 0 ? (
              <Alert
                variant="info"
                announce="none"
                title={`${plural(status.conflicts, 'conflicto', 'conflictos')} por resolver`}
                actions={
                  <ButtonLink href="/cuenta/conflictos/" size="sm">
                    Revisar conflictos
                  </ButtonLink>
                }
              >
                {status.conflicts === 1
                  ? 'Un elemento cambió en otro dispositivo. Tu versión sigue guardada aquí y no se ha sobrescrito nada.'
                  : 'Varios elementos cambiaron en otro dispositivo. Tus versiones siguen guardadas aquí y no se ha sobrescrito nada.'}
              </Alert>
            ) : null}
            <SyncProblemsList />
            {syncProblem ? <Alert variant="error">{syncProblem}</Alert> : null}

            <Button
              variant="secondary"
              className="self-start"
              icon={<RefreshCw aria-hidden="true" size={20} />}
              isLoading={isSyncing || status.syncing}
              loadingLabel="Sincronizando…"
              onPress={() => void syncNow(false)}
            >
              Sincronizar ahora
            </Button>
          </div>
        </section>

        <StoresSection />

        <section aria-labelledby="cuenta-sesion">
          <h2 id="cuenta-sesion" className="text-xl text-fg">
            Sesión
          </h2>
          <div className={`mt-3 flex flex-col items-start gap-3 ${SECTION}`}>
            <p className="text-base text-fg-muted">
              Al cerrar sesión se borran de este dispositivo tus recetas y planes descargados.
              Siguen en tu cuenta.
            </p>
            <Button
              variant="destructive-outline"
              icon={<LogOut aria-hidden="true" size={20} />}
              isLoading={isChecking}
              loadingLabel="Revisando cambios…"
              onPress={() => void askToSignOut()}
            >
              Cerrar sesión
            </Button>
          </div>
        </section>
      </div>

      <ConfirmDialog
        isOpen={atRisk !== null}
        onOpenChange={(open) => {
          if (!open) setAtRisk(null);
        }}
        icon={<LogOut size={24} />}
        title={
          losesChanges
            ? `¿Cerrar sesión con ${plural(atRisk ?? 0, 'cambio', 'cambios')} sin sincronizar?`
            : '¿Cerrar sesión?'
        }
        confirmLabel={losesChanges ? 'Cerrar sesión y descartar' : 'Cerrar sesión'}
        confirmingLabel="Cerrando sesión…"
        cancelLabel="Cancelar"
        alternative={
          losesChanges
            ? {
                label: 'Sincronizar primero',
                pendingLabel: 'Sincronizando…',
                onAction: syncBeforeSignOut,
              }
            : undefined
        }
        onConfirm={() => session.signOut()}
      >
        {losesChanges ? (
          <>
            <p>
              {atRisk === 1
                ? 'Tienes 1 cambio sin sincronizar. Si cierras sesión ahora se perderá.'
                : `Tienes ${atRisk} cambios sin sincronizar. Si cierras sesión ahora se perderán.`}
            </p>
            {syncFirst === 'still-pending' ? (
              <Alert variant="warning" className="mt-3">
                {!status.online
                  ? 'No hay conexión, así que no se pudieron enviar. Conéctate a internet e inténtalo de nuevo.'
                  : needsReview > 0
                    ? 'Algunos cambios no se pueden enviar hasta que los revises en esta pantalla, en Sincronización.'
                    : 'No pudimos enviarlos. Inténtalo de nuevo en un momento.'}
              </Alert>
            ) : null}
          </>
        ) : (
          <>
            {syncFirst === 'sent' ? (
              <Alert variant="success" className="mb-3">
                Tus cambios ya se enviaron. Puedes cerrar sesión sin perder nada.
              </Alert>
            ) : null}
            <p>
              Se borrarán de este dispositivo tus recetas y planes descargados. Seguirán en tu
              cuenta.
            </p>
          </>
        )}
      </ConfirmDialog>
    </>
  );
}
