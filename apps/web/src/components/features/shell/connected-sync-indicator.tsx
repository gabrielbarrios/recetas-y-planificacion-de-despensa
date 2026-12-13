'use client';

import { ButtonLink, SyncStatusIndicator } from '@/components/ui';
import { useSyncStatus, useWorkspace } from '@/data';

/** Sync indicator wired to the open account's sync controller. */
export function ConnectedSyncIndicator({ className }: { className?: string }) {
  const { sync } = useWorkspace();
  const status = useSyncStatus();
  const kind = status.indicator.kind;

  return (
    <SyncStatusIndicator
      className={className}
      state={status.indicator}
      lastSyncedAt={status.lastSyncedAt}
      onSyncNow={() => void sync.requestSync()}
      onRetry={() => void sync.retryFailed()}
      footer={(close) =>
        kind === 'conflict' ? (
          // DESIGN_SYSTEM §5.21: the conflicts state leads to the resolution screen.
          <ButtonLink
            href="/cuenta/conflictos/"
            size="sm"
            className="mt-1 self-start"
            onClick={close}
          >
            Revisar conflictos
          </ButtonLink>
        ) : kind === 'error' ? (
          <ButtonLink href="/cuenta/" variant="link" className="self-start" onClick={close}>
            Ver detalle en Cuenta
          </ButtonLink>
        ) : null
      }
    />
  );
}
