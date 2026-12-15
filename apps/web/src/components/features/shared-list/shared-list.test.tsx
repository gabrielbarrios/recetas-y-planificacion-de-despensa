import { UNIT_SEED } from '@despensa/shared';
import type { SharedListItem } from '@despensa/types';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastRegion } from '@/components/ui';
import type * as HooksModule from '@/data/hooks/index';
import { errorResponse } from '@/test/fake-server';
import type { TestWorkspace } from '@/test/harness';
import { addRecipeWith, lunchAndDinner } from '@/test/shopping';
import { createUiState, openUiWorkspace, workspaceOf } from '@/test/ui-workspace';
import { describeSharedItem } from '../shopping/shopping-text';
import { SHARED_UNAVAILABLE_TITLE, SharedListScreen } from './shared-list-screen';
import { SHARED_WITH_YOU_TITLE, SharedWithYou } from './shared-with-you';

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
  usePathname: () => '/compartida/',
}));

vi.mock('next/link', () => ({
  default: ({ href, children, ...props }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

const unitUid = (name: string) => UNIT_SEED.find((unit) => unit.name === name)?.uid ?? '';
const CUSTOM_UNIT = 'c0000000-0000-4000-8000-000000000009';

const MILK = 'b0000000-0000-4000-8000-000000000001';
const BREAD = 'b0000000-0000-4000-8000-000000000002';
const SOAP = 'b0000000-0000-4000-8000-000000000003';

const item = (
  uid: string,
  name: string,
  overrides: Partial<SharedListItem> = {},
): SharedListItem => ({
  uid,
  ingredientName: name,
  quantity: { num: 2, den: 1 },
  unitUid: unitUid('Pieza'),
  unitName: 'Pieza',
  storeName: null,
  origin: 'recipes',
  checked: false,
  checkedAt: null,
  checkedBy: null,
  sortOrder: 0,
  ...overrides,
});

const milk = item(MILK, 'Leche', { storeName: 'Mercado', sortOrder: 0 });
const bread = item(BREAD, 'Pan', {
  storeName: 'Mercado',
  sortOrder: 1,
  checked: true,
  checkedAt: '2026-12-14T09:00:00.000Z',
  checkedBy: 'luis',
});
const soap = item(SOAP, 'Jabón', { sortOrder: 2 });
const nameOf = (entry: SharedListItem) => describeSharedItem(entry).full;

const offline = () => {
  throw new TypeError('offline');
};

describe('amounts on the shared page', () => {
  it('catalog units read as in Compras by their uid; custom units read as fractions', () => {
    const half = { num: 3, den: 2 };
    expect(
      describeSharedItem(
        item(MILK, 'Arroz', { quantity: half, unitUid: unitUid('Kilogramo'), unitName: 'kg' }),
      ).full,
    ).toBe('1.5 kg de arroz');
    expect(
      describeSharedItem(
        item(MILK, 'Arroz', { quantity: half, unitUid: CUSTOM_UNIT, unitName: 'kg' }),
      ).full,
    ).toBe('1 1/2 kg de arroz');
  });
});

describe('the shared list page (/compartida/?t=)', { timeout: 20_000 }, () => {
  let ws: TestWorkspace;
  let user: ReturnType<typeof userEvent.setup>;

  const open = (token: string) => {
    ui().search = new URLSearchParams({ t: token });
    render(
      <>
        <SharedListScreen />
        <ToastRegion />
      </>,
    );
  };

  beforeEach(async () => {
    state.current = createUiState();
    ws = await openUiWorkspace(ui());
    user = userEvent.setup();
  });

  afterEach(async () => {
    ws.server.intercept(null);
    await ws.store.destroy();
  });

  it('shows only the list: plan, dates, whose it is, products by store with who marked them', async () => {
    const token = ws.server.shareForeignList({ items: [milk, bread, soap] });
    open(token);

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Semana del 14 dic' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Lista de ana')).toBeInTheDocument();
    expect(screen.getByText('1 de 3 comprados')).toBeInTheDocument();

    const headings = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);
    expect(headings).toEqual(['Mercado', 'Sin asignar']);
    const market = screen.getByRole('list', { name: 'Mercado' });
    expect(within(market).getByRole('checkbox', { name: nameOf(milk) })).not.toBeChecked();
    const breadBox = within(market).getByRole('checkbox', { name: nameOf(bread) });
    expect(breadBox).toBeChecked();

    // Who marked it: a text tag, read as words by screen readers.
    const breadRow = breadBox.closest('li') as HTMLElement;
    expect(within(breadRow).getByText('marcado por luis')).toHaveClass('sr-only');
    expect(within(breadRow).getByText('@luis')).toHaveAttribute('aria-hidden', 'true');
    const milkRow = screen.getByRole('checkbox', { name: nameOf(milk) }).closest('li');
    expect(within(milkRow as HTMLElement).queryByText(/marcado por/)).toBeNull();

    // No owner tools on this page.
    for (const name of [/PDF/, /Imprimir/, /Revisar despensa/, 'Plan']) {
      expect(screen.queryByRole('button', { name })).toBeNull();
      expect(screen.queryByRole('tab', { name })).toBeNull();
    }
    expect(screen.queryByText(/Esta es tu lista/)).toBeNull();
    // Opening it made the tester a member.
    expect(ws.server.foreignShared.get(token)?.members.has('tester')).toBe(true);
  });

  it('a mark is sent, tagged with the user and announced with the progress', async () => {
    const token = ws.server.shareForeignList({ items: [milk, bread] });
    open(token);
    const box = await screen.findByRole('checkbox', { name: nameOf(milk) });

    await user.click(box);

    expect(box).toBeChecked();
    await waitFor(() =>
      expect(screen.getByText('2 de 2 comprados. Lista completa')).toBeInTheDocument(),
    );
    const row = box.closest('li') as HTMLElement;
    expect(within(row).getByText('marcado por tester')).toBeInTheDocument();
    expect(ws.server.foreignShared.get(token)?.items[0]).toMatchObject({
      checked: true,
      checkedBy: 'tester',
    });
    expect(
      screen.getByText('2 de 2 comprados', { selector: '[data-shared-progress]' }),
    ).toBeInTheDocument();
  });

  it('"Ocultar comprados" hides checked products and moves focus to the next one', async () => {
    const token = ws.server.shareForeignList({ items: [milk, bread, soap] });
    open(token);
    const hide = await screen.findByRole('checkbox', { name: 'Ocultar comprados' });
    expect(hide).not.toBeChecked();
    expect(screen.getByRole('checkbox', { name: nameOf(bread) })).toBeInTheDocument();

    await user.click(hide);
    expect(screen.queryByRole('checkbox', { name: nameOf(bread) })).toBeNull();
    // The progress still counts every product.
    expect(
      screen.getByText('1 de 3 comprados', { selector: '[data-shared-progress]' }),
    ).toBeInTheDocument();

    // Checking a product hides it and focus lands on the next pending one.
    await user.click(screen.getByRole('checkbox', { name: nameOf(milk) }));
    await waitFor(() => expect(screen.queryByRole('checkbox', { name: nameOf(milk) })).toBeNull());
    await waitFor(() => expect(screen.getByRole('checkbox', { name: nameOf(soap) })).toHaveFocus());

    await user.click(hide);
    expect(screen.getByRole('checkbox', { name: nameOf(milk) })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: nameOf(bread) })).toBeChecked();
  });

  it('a mark that cannot be sent is undone, announced and the list flagged as not up to date', async () => {
    const token = ws.server.shareForeignList({ items: [milk] });
    open(token);
    const box = await screen.findByRole('checkbox', { name: nameOf(milk) });
    ws.server.intercept(offline);

    await user.click(box);

    const message = `No se pudo marcar ${nameOf(milk)}: revisa tu conexión.`;
    await waitFor(() => expect(box).not.toBeChecked());
    expect((await screen.findAllByText(message)).length).toBeGreaterThan(0);
    expect(screen.getByText(/puede que la lista no esté al día/)).toBeInTheDocument();
  });

  it('the owner sees a note and a link to the full list in Compras', async () => {
    const atole = await addRecipeWith(ws, 'Atole', [['Leche', '1', 'Taza']]);
    const plan = await ws.plans.accept(lunchAndDinner(atole.uid, null));
    await ws.engine.runCycle();
    const shopping = await ws.shoppingLists.forPlan(plan.uid);
    if (!shopping) throw new Error('No list');
    const share = await ws.listSharing.share(shopping.list);
    open(share.token);

    expect(await screen.findByText(/Esta es tu lista/)).toBeInTheDocument();
    expect(screen.getByText('Lista de tester')).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByRole('link', { name: 'Ir a Compras' })).toHaveAttribute(
        'href',
        expect.stringContaining(plan.uid),
      ),
    );
  });

  it('a link that no longer works says so', async () => {
    const token = ws.server.shareForeignList({ items: [milk] });
    ws.server.revokeForeignList(token);
    open(token);

    expect(
      await screen.findByRole('heading', { level: 1, name: SHARED_UNAVAILABLE_TITLE }),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Ir a Despensa' })).toHaveAttribute(
      'href',
      '/despensa/',
    );
  });

  it('a malformed token is unavailable without asking the server', async () => {
    open('no-es-un-token');

    expect(
      await screen.findByRole('heading', { level: 1, name: SHARED_UNAVAILABLE_TITLE }),
    ).toBeInTheDocument();
    expect(ws.server.callsTo('GET', '/shared-lists')).toHaveLength(0);
  });

  it('offline: a clear message and a retry that reads the list', async () => {
    const token = ws.server.shareForeignList({ items: [milk] });
    ws.server.intercept(offline);
    open(token);

    expect(await screen.findByText('Sin conexión')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'Lista compartida' })).toBeInTheDocument();

    ws.server.intercept(null);
    await user.click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(await screen.findByRole('checkbox', { name: nameOf(milk) })).toBeInTheDocument();
  });

  it('a server error offers to try again', async () => {
    const token = ws.server.shareForeignList({ items: [milk] });
    ws.server.intercept(() => errorResponse(500, 'INTERNAL_ERROR', 'Error'));
    open(token);

    expect(await screen.findByText(/Algo salió mal de nuestro lado/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reintentar' })).toBeInTheDocument();
  });
});

describe('"Compartidas contigo" in Despensa', { timeout: 20_000 }, () => {
  let ws: TestWorkspace;

  beforeEach(async () => {
    state.current = createUiState();
    ws = await openUiWorkspace(ui());
  });

  afterEach(async () => {
    ws.server.intercept(null);
    await ws.store.destroy();
  });

  it('lists the lists the user joined, with dates, owner, progress and a link to each', async () => {
    const joined = ws.server.shareForeignList({ items: [milk, bread], members: ['tester'] });
    ws.server.shareForeignList({ planName: 'No abierta', members: ['otra'] });
    render(<SharedWithYou />);

    expect(
      screen.getByRole('heading', { level: 2, name: SHARED_WITH_YOU_TITLE }),
    ).toBeInTheDocument();
    const link = await screen.findByRole('link', { name: 'Semana del 14 dic' });
    expect(link).toHaveAttribute('href', `/compartida/?t=${joined}`);
    const card = link.closest('li') as HTMLElement;
    expect(within(card).getByText('Lista de ana')).toBeInTheDocument();
    expect(within(card).getByText('1 de 2 comprados')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'No abierta' })).toBeNull();
  });

  it('says when nobody has shared a list yet', async () => {
    render(<SharedWithYou />);
    expect(await screen.findByText(/Nadie te ha compartido una lista todavía/)).toBeInTheDocument();
  });

  it('offline: a clear message and no request', async () => {
    ui().network = { connected: false, serverReachable: false };
    render(<SharedWithYou />);

    expect(
      screen.getByText(
        /Sin conexión. Las listas que otras personas te compartieron se ven con internet./,
      ),
    ).toBeInTheDocument();
    expect(ws.server.callsTo('GET', '/shared-lists')).toHaveLength(0);
  });

  it('a server error offers to try again', async () => {
    ws.server.intercept(() => errorResponse(500, 'INTERNAL_ERROR', 'Error'));
    render(<SharedWithYou />);
    const retry = await screen.findByRole('button', { name: 'Reintentar' });

    ws.server.shareForeignList({ members: ['tester'] });
    ws.server.intercept(null);
    await userEvent.setup().click(retry);
    expect(await screen.findByRole('link', { name: 'Semana del 14 dic' })).toBeInTheDocument();
  });
});
