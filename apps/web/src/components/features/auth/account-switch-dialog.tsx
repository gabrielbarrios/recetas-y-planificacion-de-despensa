'use client';

import { TriangleAlert } from 'lucide-react';
import { ConfirmDialog } from '@/components/ui';
import { useSessionManager, type SignInResult } from '@/data';

export type AccountConflict = Extract<SignInResult, { kind: 'account-conflict' }>;

export interface AccountSwitchDialogProps {
  conflict: AccountConflict | null;
  onClose: () => void;
}

/**
 * Shown when someone signs in on a device that still holds another account's
 * unsent changes (OFFLINE_STRATEGY §9): continuing deletes them.
 */
export function AccountSwitchDialog({ conflict, onClose }: AccountSwitchDialogProps) {
  const session = useSessionManager();
  const pending = conflict?.pending ?? 0;
  const username = conflict?.previousUser.username ?? '';

  return (
    <ConfirmDialog
      isOpen={conflict !== null}
      onOpenChange={(open) => {
        if (open) return;
        // Cancelled: end the session just created and keep the other account's data.
        void session.cancelAccountSwitch();
        onClose();
      }}
      icon={<TriangleAlert size={24} />}
      title="¿Entrar con otra cuenta?"
      confirmLabel={pending === 1 ? 'Entrar y perder ese cambio' : 'Entrar y perder esos cambios'}
      confirmingLabel="Entrando…"
      cancelLabel="Cancelar"
      onConfirm={() => session.confirmAccountSwitch()}
    >
      {pending === 1
        ? `En este dispositivo hay 1 cambio sin enviar de la cuenta «${username}». Si continúas, se perderá.`
        : `En este dispositivo hay ${pending} cambios sin enviar de la cuenta «${username}». Si continúas, se perderán.`}
    </ConfirmDialog>
  );
}
