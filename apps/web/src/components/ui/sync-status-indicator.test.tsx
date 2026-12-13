import type { SyncIndicatorState } from '@despensa/shared';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { SyncStatusIndicator, formatSyncTime } from './sync-status-indicator';

function open(
  state: SyncIndicatorState,
  footer?: Parameters<typeof SyncStatusIndicator>[0]['footer'],
) {
  const onSyncNow = vi.fn();
  const onRetry = vi.fn();
  render(
    <SyncStatusIndicator
      state={state}
      lastSyncedAt={null}
      onSyncNow={onSyncNow}
      onRetry={onRetry}
      footer={footer}
    />,
  );
  return { onSyncNow, onRetry };
}

describe('SyncStatusIndicator', () => {
  // OFFLINE_STRATEGY §8 / DESIGN_SYSTEM §5.21: the state is always said in words.
  it.each<[SyncIndicatorState, string, string]>([
    [{ kind: 'synced', lastSyncedAt: null }, 'Al día', 'Todo está guardado y sincronizado.'],
    [{ kind: 'syncing' }, 'Sincronizando…', 'Enviando tus cambios…'],
    [
      { kind: 'pending', count: 1 },
      '1 pendiente',
      '1 cambio guardado en este dispositivo. Se enviará en cuanto haya conexión.',
    ],
    [
      { kind: 'pending', count: 3 },
      '3 pendientes',
      '3 cambios guardados en este dispositivo. Se enviarán en cuanto haya conexión.',
    ],
    [
      { kind: 'offline', pending: 0 },
      'Sin conexión',
      'Puedes seguir usando tus recetas y planes. Tus cambios se guardan aquí y se enviarán después.',
    ],
    [
      { kind: 'error', failed: 2 },
      'Error al sincronizar',
      'No pudimos enviar tus cambios. Siguen guardados en este dispositivo.',
    ],
    [
      { kind: 'conflict', count: 1 },
      '1 conflicto',
      '1 elemento cambió en otro dispositivo. Elige qué versión conservar.',
    ],
    [
      { kind: 'conflict', count: 2 },
      '2 conflictos',
      '2 elementos cambiaron en otro dispositivo. Elige qué versión conservar.',
    ],
  ])('%j reads «%s» on the pill and explains it in the popover', async (state, label, detail) => {
    const user = userEvent.setup();
    open(state);

    const pill = screen.getByRole('button', { name: `Sincronización: ${label}` });
    expect(pill).toHaveTextContent(label);

    await user.click(pill);
    const dialog = await screen.findByRole('dialog', { name: label });
    expect(dialog).toHaveTextContent(detail);
    expect(dialog).toHaveTextContent('Última sincronización: todavía no');
  });

  it('offline with queued changes also says how many are waiting', async () => {
    const user = userEvent.setup();
    open({ kind: 'offline', pending: 3 });

    await user.click(screen.getByRole('button', { name: 'Sincronización: Sin conexión' }));

    expect(await screen.findByRole('dialog')).toHaveTextContent('3 cambios pendientes');
  });

  it('pending and synced offer "Sincronizar ahora"; an error offers "Reintentar"', async () => {
    const user = userEvent.setup();
    const pending = open({ kind: 'pending', count: 2 });
    await user.click(screen.getByRole('button', { name: 'Sincronización: 2 pendientes' }));
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Sincronizar ahora' }),
    );
    expect(pending.onSyncNow).toHaveBeenCalledTimes(1);
  });

  it('an error offers "Reintentar"', async () => {
    const user = userEvent.setup();
    const { onRetry, onSyncNow } = open({ kind: 'error', failed: 1 });

    await user.click(screen.getByRole('button', { name: 'Sincronización: Error al sincronizar' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).queryByRole('button', { name: 'Sincronizar ahora' })).toBeNull();
    await user.click(within(dialog).getByRole('button', { name: 'Reintentar' }));

    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(onSyncNow).not.toHaveBeenCalled();
  });

  it('hands the footer what closes the popover', async () => {
    const user = userEvent.setup();
    open({ kind: 'conflict', count: 1 }, (close) => (
      <button type="button" onClick={close}>
        Revisar conflictos
      </button>
    ));

    await user.click(screen.getByRole('button', { name: 'Sincronización: 1 conflicto' }));
    await user.click(await screen.findByRole('button', { name: 'Revisar conflictos' }));

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});

describe('formatSyncTime', () => {
  const now = new Date(2026, 11, 12, 15, 0);

  it('reads as today, yesterday or a date', () => {
    expect(formatSyncTime(new Date(2026, 11, 12, 10, 42).toISOString(), now)).toBe('hoy, 10:42');
    expect(formatSyncTime(new Date(2026, 11, 11, 18, 5).toISOString(), now)).toBe('ayer, 18:05');
    expect(formatSyncTime(new Date(2026, 11, 6, 9, 10).toISOString(), now)).toBe('6 dic, 09:10');
    expect(formatSyncTime(null, now)).toBe('todavía no');
  });
});
