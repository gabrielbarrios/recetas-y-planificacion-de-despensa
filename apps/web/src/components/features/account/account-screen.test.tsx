import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastRegion } from '@/components/ui';
import type { SyncStatus } from '@/data';
import type * as HooksModule from '@/data/hooks/index';
import type { TestWorkspace } from '@/test/harness';
import { createUiState, openUiWorkspace, workspaceOf } from '@/test/ui-workspace';
import { AccountScreen } from './account-screen';

const SYNCED: SyncStatus = {
  indicator: { kind: 'synced', lastSyncedAt: null },
  pending: 0,
  failed: 0,
  conflicts: 0,
  lastSyncedAt: null,
  syncing: false,
  online: true,
};

const state = vi.hoisted(() => ({
  current: null as unknown,
  status: null as unknown,
  session: { countChangesAtRisk: vi.fn(), signOut: vi.fn() },
}));
const ui = () => state.current as ReturnType<typeof createUiState>;

vi.mock('@/data/hooks/index', async (importOriginal) => ({
  ...(await importOriginal<typeof HooksModule>()),
  useWorkspace: () => workspaceOf(ui()),
  useNetwork: () => ui().network,
  useSyncStatus: () => state.status as SyncStatus,
  useSessionManager: () => state.session,
}));

vi.mock('next/link', () => ({
  default: ({ href, children, ...props }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

vi.mock('../shell/connected-sync-indicator', () => ({ ConnectedSyncIndicator: () => null }));

describe('AccountScreen', () => {
  let ws: TestWorkspace;
  let user: ReturnType<typeof userEvent.setup>;
  let view: ReturnType<typeof render>;

  const sync = () =>
    workspaceOf(ui()).sync as unknown as Record<
      'requestSync' | 'retryFailed' | 'retry' | 'discard',
      ReturnType<typeof vi.fn>
    >;
  const tree = () => (
    <>
      <AccountScreen />
      <ToastRegion />
    </>
  );
  const open = (status: Partial<SyncStatus> = {}) => {
    state.status = { ...SYNCED, ...status };
    view = render(tree());
    return view;
  };
  const setStatus = (status: Partial<SyncStatus>) => {
    state.status = { ...SYNCED, ...status };
    act(() => view.rerender(tree()));
  };
  const panel = () => screen.getByRole('region', { name: 'Sincronización' });
  const value = (term: string) => {
    const dt = within(panel()).getByText(term);
    return dt.parentElement?.querySelector('dd')?.textContent;
  };
  const completed = { outcome: 'completed', pushed: 0, conflicts: 0, failed: 0, pulled: 0 };

  beforeEach(async () => {
    state.current = createUiState();
    ws = await openUiWorkspace(ui());
    state.session.countChangesAtRisk.mockReset().mockResolvedValue(0);
    state.session.signOut.mockReset().mockResolvedValue(undefined);
    sync().requestSync.mockResolvedValue(completed);
    sync().retryFailed.mockResolvedValue(completed);
    user = userEvent.setup();
  });

  afterEach(async () => {
    await ws.store.destroy();
  });

  describe('Sincronización', () => {
    it('shows the last sync, what is pending, what failed and the conflicts', () => {
      open({
        lastSyncedAt: new Date().toISOString(),
        pending: 3,
        failed: 1,
        conflicts: 2,
        indicator: { kind: 'conflict', count: 2 },
      });

      expect(value('Última sincronización')).toMatch(/^hoy, \d{2}:\d{2}$/);
      expect(value('Cambios pendientes de enviar')).toBe('3');
      expect(value('Cambios que no se pudieron enviar')).toBe('1');
      expect(value('Conflictos por resolver')).toBe('2');
      expect(within(panel()).getByText('2 conflictos por resolver')).toBeInTheDocument();
      expect(within(panel()).getByRole('link', { name: 'Revisar conflictos' })).toHaveAttribute(
        'href',
        '/cuenta/conflictos/',
      );
      expect(within(panel()).getByText('1 cambio no se pudo enviar')).toBeInTheDocument();
    });

    it('says "Todavía no" before the first sync and has no warnings when all is well', () => {
      open();

      expect(value('Última sincronización')).toBe('Todavía no');
      expect(value('Cambios pendientes de enviar')).toBe('0');
      expect(within(panel()).queryByRole('link', { name: 'Revisar conflictos' })).toBeNull();
      expect(within(panel()).queryByText('Sin conexión')).toBeNull();
    });

    it('"Sincronizar ahora" runs a cycle and confirms it', async () => {
      open();

      await user.click(within(panel()).getByRole('button', { name: 'Sincronizar ahora' }));

      expect(sync().requestSync).toHaveBeenCalledTimes(1);
      expect(await screen.findByText('Todo está sincronizado')).toBeInTheDocument();
    });

    it('"Sincronizar ahora" without a connection says the changes are safe', async () => {
      sync().requestSync.mockResolvedValue({ ...completed, outcome: 'retry', reason: 'network' });
      open({ online: false, pending: 2, indicator: { kind: 'offline', pending: 2 } });
      expect(within(panel()).getByText('Sin conexión')).toBeInTheDocument();

      await user.click(within(panel()).getByRole('button', { name: 'Sincronizar ahora' }));

      expect(await within(panel()).findByRole('alert')).toHaveTextContent(
        'No hay conexión. Tus cambios siguen guardados en este dispositivo y se enviarán cuando vuelva.',
      );
    });

    it('"Reintentar envío" puts every refused change back in the queue', async () => {
      open({ failed: 2, indicator: { kind: 'error', failed: 2 } });
      expect(within(panel()).getByText('2 cambios no se pudieron enviar')).toBeInTheDocument();

      await user.click(within(panel()).getByRole('button', { name: 'Reintentar envío' }));

      expect(sync().retryFailed).toHaveBeenCalledTimes(1);
    });
  });

  describe('Cerrar sesión', () => {
    const signOutButton = () => screen.getByRole('button', { name: 'Cerrar sesión' });

    it('with nothing pending asks the plain question', async () => {
      open();

      await user.click(signOutButton());
      const dialog = await screen.findByRole('alertdialog', { name: '¿Cerrar sesión?' });
      expect(
        within(dialog).queryByRole('button', { name: 'Sincronizar primero' }),
      ).not.toBeInTheDocument();
      await user.click(within(dialog).getByRole('button', { name: 'Cerrar sesión' }));

      await waitFor(() => expect(state.session.signOut).toHaveBeenCalledTimes(1));
    });

    it('with changes that could not be sent offers to sync first, to discard them or to cancel', async () => {
      state.session.countChangesAtRisk.mockResolvedValue(3);
      open({ online: false, pending: 3, indicator: { kind: 'offline', pending: 3 } });

      await user.click(signOutButton());
      const dialog = await screen.findByRole('alertdialog', {
        name: '¿Cerrar sesión con 3 cambios sin sincronizar?',
      });
      expect(dialog).toHaveTextContent(
        'Tienes 3 cambios sin sincronizar. Si cierras sesión ahora se perderán.',
      );
      expect(
        within(dialog)
          .getAllByRole('button')
          .map((button) => button.textContent),
      ).toEqual(['Cerrar sesión y descartar', 'Sincronizar primero', 'Cancelar']);
      // The safe way out has the focus, never the destructive one.
      expect(within(dialog).getByRole('button', { name: 'Cancelar' })).toHaveFocus();

      await user.click(within(dialog).getByRole('button', { name: 'Cancelar' }));
      await waitFor(() => expect(dialog).not.toBeInTheDocument());
      expect(state.session.signOut).not.toHaveBeenCalled();
    });

    it('"Sincronizar primero" that cannot send says why and keeps the three choices', async () => {
      state.session.countChangesAtRisk.mockResolvedValue(1);
      open({ online: false, pending: 1, indicator: { kind: 'offline', pending: 1 } });
      await user.click(signOutButton());
      const dialog = await screen.findByRole('alertdialog', {
        name: '¿Cerrar sesión con 1 cambio sin sincronizar?',
      });
      expect(dialog).toHaveTextContent(
        'Tienes 1 cambio sin sincronizar. Si cierras sesión ahora se perderá.',
      );

      await user.click(within(dialog).getByRole('button', { name: 'Sincronizar primero' }));

      expect(await within(dialog).findByRole('status')).toHaveTextContent(
        'No hay conexión, así que no se pudieron enviar. Conéctate a internet e inténtalo de nuevo.',
      );
      expect(state.session.countChangesAtRisk).toHaveBeenCalledTimes(2);
      expect(within(dialog).getByRole('button', { name: 'Sincronizar primero' })).toBeEnabled();
      expect(state.session.signOut).not.toHaveBeenCalled();
    });

    it('"Sincronizar primero" that sends everything turns the warning into the plain question', async () => {
      state.session.countChangesAtRisk.mockResolvedValueOnce(2).mockResolvedValueOnce(0);
      open({ pending: 2, indicator: { kind: 'pending', count: 2 } });
      await user.click(signOutButton());
      const warning = await screen.findByRole('alertdialog', {
        name: '¿Cerrar sesión con 2 cambios sin sincronizar?',
      });

      await user.click(within(warning).getByRole('button', { name: 'Sincronizar primero' }));
      setStatus({});

      const dialog = await screen.findByRole('alertdialog', { name: '¿Cerrar sesión?' });
      expect(dialog).toHaveTextContent(
        'Tus cambios ya se enviaron. Puedes cerrar sesión sin perder nada.',
      );
      expect(
        within(dialog).queryByRole('button', { name: 'Sincronizar primero' }),
      ).not.toBeInTheDocument();
      await user.click(within(dialog).getByRole('button', { name: 'Cerrar sesión' }));
      await waitFor(() => expect(state.session.signOut).toHaveBeenCalledTimes(1));
    });

    it('"Cerrar sesión y descartar" signs out knowing what is lost', async () => {
      state.session.countChangesAtRisk.mockResolvedValue(2);
      open({ pending: 2, indicator: { kind: 'pending', count: 2 } });
      await user.click(signOutButton());
      const dialog = await screen.findByRole('alertdialog', {
        name: '¿Cerrar sesión con 2 cambios sin sincronizar?',
      });

      await user.click(within(dialog).getByRole('button', { name: 'Cerrar sesión y descartar' }));

      await waitFor(() => expect(state.session.signOut).toHaveBeenCalledTimes(1));
    });

    it('changes waiting for the user (refused or in conflict) are told apart from a bad connection', async () => {
      state.session.countChangesAtRisk.mockResolvedValue(1);
      open({ conflicts: 1, indicator: { kind: 'conflict', count: 1 } });
      await user.click(signOutButton());
      const dialog = await screen.findByRole('alertdialog', {
        name: '¿Cerrar sesión con 1 cambio sin sincronizar?',
      });

      await user.click(within(dialog).getByRole('button', { name: 'Sincronizar primero' }));

      expect(await within(dialog).findByRole('status')).toHaveTextContent(
        'Algunos cambios no se pueden enviar hasta que los revises en esta pantalla, en Sincronización.',
      );
    });
  });
});
