import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SyncStatus } from '@/data';
import type * as HooksModule from '@/data/hooks/index';
import { ConnectedSyncIndicator } from './connected-sync-indicator';
import { SyncAnnouncer } from './sync-announcer';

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
  status: null as unknown,
  sync: { requestSync: vi.fn(), retryFailed: vi.fn() },
}));

vi.mock('@/data/hooks/index', async (importOriginal) => ({
  ...(await importOriginal<typeof HooksModule>()),
  useWorkspace: () => ({ sync: state.sync }),
  useSyncStatus: () => state.status as SyncStatus,
}));

vi.mock('next/link', () => ({
  default: ({
    href,
    children,
    onClick,
    ...props
  }: {
    href: string;
    children: React.ReactNode;
    onClick?: () => void;
  }) => (
    <a
      href={href}
      {...props}
      onClick={(event) => {
        event.preventDefault();
        onClick?.();
      }}
    >
      {children}
    </a>
  ),
}));

describe('ConnectedSyncIndicator', () => {
  let user: ReturnType<typeof userEvent.setup>;

  beforeEach(() => {
    state.sync.requestSync.mockReset();
    state.sync.retryFailed.mockReset();
    user = userEvent.setup();
  });

  it('with conflicts, opens the resolution screen from the popover', async () => {
    state.status = { ...SYNCED, conflicts: 2, indicator: { kind: 'conflict', count: 2 } };
    render(<ConnectedSyncIndicator />);

    await user.click(screen.getByRole('button', { name: 'Sincronización: 2 conflictos' }));
    const link = within(await screen.findByRole('dialog', { name: '2 conflictos' })).getByRole(
      'link',
      { name: 'Revisar conflictos' },
    );
    expect(link).toHaveAttribute('href', '/cuenta/conflictos/');

    // Following it closes the popover: the navigation bar outlives the page change.
    await user.click(link);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('with refused changes, retries from the popover and links to the detail in Cuenta', async () => {
    state.status = { ...SYNCED, failed: 1, indicator: { kind: 'error', failed: 1 } };
    render(<ConnectedSyncIndicator />);

    await user.click(screen.getByRole('button', { name: 'Sincronización: Error al sincronizar' }));
    const dialog = await screen.findByRole('dialog', { name: 'Error al sincronizar' });
    expect(within(dialog).getByRole('link', { name: 'Ver detalle en Cuenta' })).toHaveAttribute(
      'href',
      '/cuenta/',
    );
    await user.click(within(dialog).getByRole('button', { name: 'Reintentar' }));

    expect(state.sync.retryFailed).toHaveBeenCalledTimes(1);
  });

  it('up to date, syncs on demand and shows no extra link', async () => {
    state.status = SYNCED;
    render(<ConnectedSyncIndicator />);

    await user.click(screen.getByRole('button', { name: 'Sincronización: Al día' }));
    const dialog = await screen.findByRole('dialog', { name: 'Al día' });
    expect(within(dialog).queryByRole('link')).toBeNull();
    await user.click(within(dialog).getByRole('button', { name: 'Sincronizar ahora' }));

    expect(state.sync.requestSync).toHaveBeenCalledTimes(1);
  });
});

describe('SyncAnnouncer', () => {
  const region = () => document.querySelector('[aria-live="polite"]');
  const show = (view: ReturnType<typeof render>, status: Partial<SyncStatus>) => {
    state.status = { ...SYNCED, ...status };
    act(() => view.rerender(<SyncAnnouncer />));
  };

  it('announces going offline, coming back, errors and conflicts, never a routine cycle', () => {
    state.status = SYNCED;
    const view = render(<SyncAnnouncer />);
    // Present and empty from the first render.
    expect(region()).toBeEmptyDOMElement();

    show(view, { syncing: true, indicator: { kind: 'syncing' } });
    show(view, {});
    expect(region()).toBeEmptyDOMElement();

    show(view, { online: false, indicator: { kind: 'offline', pending: 1 } });
    expect(region()).toHaveTextContent('Sin conexión. Tus cambios se guardan en este dispositivo.');

    show(view, { syncing: true, indicator: { kind: 'syncing' } });
    show(view, {});
    expect(region()).toHaveTextContent('Conexión recuperada. Todo sincronizado.');

    show(view, { failed: 1, indicator: { kind: 'error', failed: 1 } });
    expect(region()).toHaveTextContent(
      'No pudimos enviar tus cambios. Siguen guardados en este dispositivo.',
    );

    show(view, { conflicts: 1, indicator: { kind: 'conflict', count: 1 } });
    expect(region()).toHaveTextContent('1 conflicto por revisar');
    show(view, { conflicts: 2, indicator: { kind: 'conflict', count: 2 } });
    expect(region()).toHaveTextContent('2 conflictos por revisar');
  });
});
