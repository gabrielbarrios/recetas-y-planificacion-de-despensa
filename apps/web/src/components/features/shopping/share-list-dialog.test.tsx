import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastRegion } from '@/components/ui';
import type * as HooksModule from '@/data/hooks/index';
import type { TestWorkspace } from '@/test/harness';
import { addRecipeWith, listItems, lunchAndDinner } from '@/test/shopping';
import { createUiState, openUiWorkspace, workspaceOf } from '@/test/ui-workspace';
import { PlanDetailScreen } from '../plans/plan-detail-screen';
import { membersText, shareMessage, whatsAppUrl } from './share-list-dialog';

const state = vi.hoisted(() => ({ current: null as unknown }));
const ui = () => state.current as ReturnType<typeof createUiState>;

vi.mock('@/data/hooks/index', async (importOriginal) => ({
  ...(await importOriginal<typeof HooksModule>()),
  useWorkspace: () => workspaceOf(ui()),
  useNetwork: () => ui().network,
  useSyncStatus: () => ({
    online: ui().network.connected,
    syncing: false,
    pending: 0,
    failed: 0,
    conflicts: 0,
  }),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ui().router,
  useSearchParams: () => ui().search,
  usePathname: () => '/despensa/plan/',
}));

vi.mock('next/link', () => ({
  default: ({ href, children, ...props }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

vi.mock('../shell/connected-sync-indicator', () => ({ ConnectedSyncIndicator: () => null }));

const TITLE = 'Compartir lista de compras';

describe('texts of the share dialog', () => {
  it('the WhatsApp message names the plan, its dates, the link and that an account is needed', () => {
    const message = shareMessage('Lunes en casa', 'Dic 7, 2026', 'https://x.test/compartida/?t=a');
    expect(message).toBe(
      'Te comparto la lista de compras «Lunes en casa» (Dic 7, 2026) para que la completemos juntos. ' +
        'Ábrela con tu cuenta de Despensa: https://x.test/compartida/?t=a',
    );
    expect(whatsAppUrl('a b&c')).toBe('https://wa.me/?text=a%20b%26c');
  });

  it('lists members in words', () => {
    expect(membersText(['ana'])).toBe('Compartida con: @ana');
    expect(membersText(['ana', 'luis', 'eva'])).toBe('Compartida con: @ana, @luis y @eva');
  });
});

describe('"Compartir lista" in Compras', { timeout: 20_000 }, () => {
  let ws: TestWorkspace;
  let user: ReturnType<typeof userEvent.setup>;

  const syncedPlan = async () => {
    const atole = await addRecipeWith(ws, 'Atole', [['Leche', '1', 'Taza']]);
    const plan = await ws.plans.accept(lunchAndDinner(atole.uid, null));
    await ws.engine.runCycle();
    return plan;
  };
  const open = async (planUid: string) => {
    ui().search = new URLSearchParams({ id: planUid, tab: 'compras' });
    render(
      <>
        <PlanDetailScreen />
        <ToastRegion />
      </>,
    );
    await screen.findByRole('checkbox', { name: '1 taza de leche' });
  };
  const openDialog = async () => {
    await user.click(screen.getByRole('button', { name: 'Compartir lista' }));
    return screen.findByRole('dialog', { name: TITLE });
  };

  beforeEach(async () => {
    state.current = createUiState();
    ws = await openUiWorkspace(ui());
    user = userEvent.setup();
  });

  afterEach(async () => {
    await ws.store.destroy();
    Reflect.deleteProperty(navigator, 'share');
  });

  it('creates the link, then offers WhatsApp with the message and link, and says it is shared', async () => {
    const plan = await syncedPlan();
    await open(plan.uid);
    const dialog = await openDialog();
    expect(dialog).toHaveTextContent('Necesita una cuenta de Despensa');

    await user.click(within(dialog).getByRole('button', { name: 'Crear enlace' }));

    const field = await within(dialog).findByRole('textbox', { name: 'Enlace de la lista' });
    const share = (await ws.shoppingLists.forPlan(plan.uid))?.list.share;
    const url = `${window.location.origin}/compartida/?t=${share?.token}`;
    expect(field).toHaveValue(url);
    const whatsapp = within(dialog).getByRole('link', {
      name: 'Compartir por WhatsApp, se abre en otra pestaña',
    });
    expect(whatsapp).toHaveAttribute(
      'href',
      whatsAppUrl(shareMessage('Lunes en casa', 'Dic 7, 2026', url)),
    );
    expect(whatsapp).toHaveAttribute('target', '_blank');
    expect(within(dialog).getByText('Todavía nadie ha abierto el enlace.')).toBeInTheDocument();
    expect(within(dialog).getByRole('status')).toHaveTextContent('Enlace creado');
    // Without the system share sheet, no "Compartir…".
    expect(within(dialog).queryByRole('button', { name: 'Compartir…' })).not.toBeInTheDocument();

    await user.keyboard('{Escape}');
    expect(await screen.findByText(/Lista compartida por enlace\./)).toBeInTheDocument();
  });

  it('"Copiar enlace" copies it and confirms in words', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    const plan = await syncedPlan();
    const list = (await ws.shoppingLists.forPlan(plan.uid))?.list;
    if (!list) throw new Error('No list');
    const share = await ws.listSharing.share(list);
    await open(plan.uid);
    const dialog = await openDialog();
    // user-event installs its own clipboard on setup: replace it afterwards.
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });

    await user.click(within(dialog).getByRole('button', { name: 'Copiar enlace' }));

    expect(writeText).toHaveBeenCalledWith(
      `${window.location.origin}/compartida/?t=${share.token}`,
    );
    expect(within(dialog).getByRole('status')).toHaveTextContent('Enlace copiado');
  });

  it('"Compartir…" uses the system share sheet when there is one', async () => {
    const shareSheet = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'share', { value: shareSheet, configurable: true });
    const plan = await syncedPlan();
    const list = (await ws.shoppingLists.forPlan(plan.uid))?.list;
    if (!list) throw new Error('No list');
    await ws.listSharing.share(list);
    await open(plan.uid);
    const dialog = await openDialog();

    await user.click(within(dialog).getByRole('button', { name: 'Compartir…' }));

    expect(shareSheet).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Lista de compras: Lunes en casa' }),
    );
  });

  it('shows who joined, and "Dejar de compartir" asks first and then revokes', async () => {
    const plan = await syncedPlan();
    const list = (await ws.shoppingLists.forPlan(plan.uid))?.list;
    if (!list) throw new Error('No list');
    const share = await ws.listSharing.share(list);
    await ws.shoppingLists.applyShare(list.uid, {
      ...share,
      members: [{ username: 'ana' }, { username: 'luis' }],
    });
    await open(plan.uid);
    expect(screen.getByText(/Compartida con: @ana y @luis\./)).toBeInTheDocument();
    const dialog = await openDialog();
    expect(within(dialog).getByText('Compartida con: @ana y @luis')).toBeInTheDocument();

    await user.click(within(dialog).getByRole('button', { name: 'Dejar de compartir' }));
    const confirm = await screen.findByRole('alertdialog', {
      name: '¿Dejar de compartir «Lunes en casa»?',
    });
    expect(within(confirm).getByRole('button', { name: 'Cancelar' })).toHaveFocus();
    expect(confirm).toHaveTextContent('quienes se unieron ya no verán la lista');
    await user.click(within(confirm).getByRole('button', { name: 'Dejar de compartir' }));

    expect(await within(dialog).findByRole('button', { name: 'Crear enlace' })).toBeInTheDocument();
    expect(ws.server.callsTo('DELETE', `/shopping-lists/${list.uid}/share`)).toHaveLength(1);
    expect((await ws.shoppingLists.forPlan(plan.uid))?.list.share).toBeNull();
  });

  it('offline: explains it and nothing can be created', async () => {
    const plan = await syncedPlan();
    await open(plan.uid);
    ui().network = { connected: false, serverReachable: false };
    const dialog = await openDialog();

    expect(within(dialog).getByText(/Sin conexión\. Para compartir la lista/)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Crear enlace' })).toBeDisabled();
  });

  it('a list not sent yet: says to wait for the sync', async () => {
    const atole = await addRecipeWith(ws, 'Atole', [['Leche', '1', 'Taza']]);
    const plan = await ws.plans.accept(lunchAndDinner(atole.uid, null));
    await open(plan.uid);
    const dialog = await openDialog();

    await user.click(within(dialog).getByRole('button', { name: 'Crear enlace' }));

    expect(
      await within(dialog).findByText(/La lista todavía no llega al servidor\./),
    ).toBeInTheDocument();
  });

  it('a product checked by someone shows who, also in words', async () => {
    const plan = await syncedPlan();
    const [milk] = await listItems(ws, plan.uid);
    ws.server.remoteCheck(milk?.uid ?? '', true, '2026-12-14T12:00:00.000Z', 'ana');
    await ws.engine.runCycle();
    await open(plan.uid);

    const row = screen
      .getByRole('checkbox', { name: '1 taza de leche' })
      .closest<HTMLElement>('li');
    if (!row) throw new Error('No row');
    await waitFor(() => expect(within(row).getByText('marcado por ana')).toBeInTheDocument());
    expect(within(row).getByText('@ana')).toBeInTheDocument();
  });
});
