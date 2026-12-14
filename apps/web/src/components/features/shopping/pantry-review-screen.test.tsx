import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastRegion } from '@/components/ui';
import type * as HooksModule from '@/data/hooks/index';
import type { TestWorkspace } from '@/test/harness';
import { addRecipeWith, listItems, lunchAndDinner, readItems } from '@/test/shopping';
import { createUiState, openUiWorkspace, workspaceOf } from '@/test/ui-workspace';
import { PantryReviewScreen, validateExtra } from './pantry-review-screen';

const state = vi.hoisted(() => ({ current: null as unknown }));
const ui = () => state.current as ReturnType<typeof createUiState>;

vi.mock('@/data/hooks/index', async (importOriginal) => ({
  ...(await importOriginal<typeof HooksModule>()),
  useWorkspace: () => workspaceOf(ui()),
  useNetwork: () => ui().network,
  useSyncStatus: () => ({ online: true, syncing: false, pending: 0, failed: 0, conflicts: 0 }),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ui().router,
  useSearchParams: () => ui().search,
  usePathname: () => '/despensa/revisar/',
}));

vi.mock('next/link', () => ({
  default: ({ href, children, ...props }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

vi.mock('../shell/connected-sync-indicator', () => ({ ConnectedSyncIndicator: () => null }));

describe('PantryReviewScreen', () => {
  let ws: TestWorkspace;
  let user: ReturnType<typeof userEvent.setup>;

  const open = (planUid: string, fromNewPlan = false) => {
    ui().search = new URLSearchParams(fromNewPlan ? { id: planUid, nuevo: '1' } : { id: planUid });
    return render(
      <>
        <PantryReviewScreen />
        <ToastRegion />
      </>,
    );
  };
  /** The example of the request: 6 eggs, 1 l of oil and 1/2 kg of ham at the Súper. */
  const omelettePlan = async () => {
    const omelette = await addRecipeWith(ws, 'Omelette', [
      ['Huevo', '6', 'Pieza'],
      ['Aceite', '1', 'Litro'],
      ['Jamón', '1/2', 'Kilogramo', 'Súper'],
    ]);
    return ws.plans.accept(lunchAndDinner(omelette.uid, null, { name: 'Desayunos' }));
  };
  const buyList = () =>
    screen
      .getByRole('heading', { level: 2, name: 'Para comprar' })
      .closest('section') as HTMLElement;
  const homeList = () =>
    screen
      .getByRole('heading', { level: 2, name: 'Ya lo tengo' })
      .closest('section') as HTMLElement;
  const form = () => screen.getByRole('form', { name: /Agregar a la lista|Editar producto/ });
  const toastWith = async (text: string) =>
    (await screen.findByText(text)).closest('[role="alertdialog"]') as HTMLElement;

  beforeEach(async () => {
    state.current = createUiState();
    ws = await openUiWorkspace(ui());
    user = userEvent.setup();
  });

  afterEach(async () => {
    await ws.store.destroy();
  });

  it('shows the list by store, says the plan was saved and leads on to the shopping list', async () => {
    const plan = await omelettePlan();
    open(plan.uid, true);

    await screen.findByRole('heading', { level: 2, name: 'Para comprar' });
    expect(screen.getByRole('heading', { level: 1, name: 'Revisa tu despensa' })).toBeVisible();
    expect(screen.getByText(/Tu plan «Desayunos» quedó guardado\./)).toBeInTheDocument();
    const buy = buyList();
    expect(
      within(buy)
        .getAllByRole('heading', { level: 3 })
        .map((heading) => heading.textContent),
    ).toEqual(['Súper', 'Sin asignar']);
    expect(within(buy).getByText('3 productos')).toBeInTheDocument();
    expect(
      within(buy).getByRole('button', { name: 'No lo necesito: 1 l de aceite vegetal' }),
    ).toBeInTheDocument();
    expect(within(homeList()).getByText(/Nada por ahora/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Continuar a la lista de compras' })).toHaveAttribute(
      'href',
      `/despensa/plan/?id=${plan.uid}&tab=compras`,
    );
    expect(screen.getByRole('link', { name: 'Desayunos' })).toHaveAttribute(
      'href',
      `/despensa/plan/?id=${plan.uid}`,
    );
  });

  it('"No lo necesito" moves a product to "Ya lo tengo" and "Volver a agregar" brings it back', async () => {
    const plan = await omelettePlan();
    open(plan.uid);

    await user.click(
      await screen.findByRole('button', { name: 'No lo necesito: 1 l de aceite vegetal' }),
    );

    const home = homeList();
    const back = await within(home).findByRole('button', {
      name: 'Volver a agregar: 1 l de aceite vegetal',
    });
    expect(within(buyList()).queryByText(/aceite/)).not.toBeInTheDocument();
    expect(within(buyList()).getByText('2 productos')).toBeInTheDocument();
    expect(screen.getByText('1 l de aceite vegetal pasó a «Ya lo tengo»')).toBeInTheDocument();
    // Focus moves on to the next product to review.
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'No lo necesito: 6 piezas de huevo' }),
      ).toHaveFocus(),
    );
    expect((await listItems(ws, plan.uid)).filter((item) => item.excluded)).toHaveLength(1);
    expect((await ws.outbox()).filter((op) => op.entity === 'shopping-list')).toHaveLength(1);

    await user.click(back);

    expect(
      await within(buyList()).findByRole('button', {
        name: 'No lo necesito: 1 l de aceite vegetal',
      }),
    ).toBeInTheDocument();
    expect(within(homeList()).getByText(/Nada por ahora/)).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByRole('heading', { level: 2, name: 'Ya lo tengo' })).toHaveFocus(),
    );
  });

  it('adds an extra with a new ingredient, a fraction and a store, all offline', async () => {
    const plan = await omelettePlan();
    ui().network = { connected: false, serverReachable: false };
    ws.server.calls.length = 0;
    open(plan.uid);
    await screen.findByRole('heading', { level: 2, name: 'Para comprar' });
    const fields = within(form());

    await user.type(fields.getByRole('combobox', { name: 'Ingrediente' }), 'Pimienta de Tabasco');
    await user.type(fields.getByLabelText('Cantidad'), '1/2');
    await user.type(fields.getByRole('combobox', { name: 'Unidad' }), 'taza');
    await user.type(fields.getByRole('combobox', { name: /Dónde comprar/ }), 'Mercado Hidalgo');
    await user.click(fields.getByRole('button', { name: 'Agregar a la lista' }));

    const market = await within(buyList()).findByRole('list', { name: 'Mercado Hidalgo' });
    const row = within(market)
      .getByText(/pimienta de tabasco/)
      .closest('li') as HTMLElement;
    expect(row).toHaveTextContent('1/2 tazas de pimienta de tabasco');
    expect(within(row).getByText('Agregado por ti')).toBeInTheDocument();
    expect(
      within(row).getByRole('button', { name: 'Editar: 1/2 tazas de pimienta de tabasco' }),
    ).toBeInTheDocument();
    expect(
      within(row).getByRole('button', { name: 'Eliminar: 1/2 tazas de pimienta de tabasco' }),
    ).toBeInTheDocument();
    // The form is ready for the next one.
    await waitFor(() =>
      expect(fields.getByRole('combobox', { name: 'Ingrediente' })).toHaveValue(''),
    );
    expect(await ws.ingredients.findByName('Pimienta de Tabasco')).toMatchObject({
      scope: 'custom',
    });
    expect(ws.server.calls).toEqual([]);
  });

  it('the form says what is missing or wrong, and nothing is added', async () => {
    const plan = await omelettePlan();
    open(plan.uid);
    await screen.findByRole('heading', { level: 2, name: 'Para comprar' });
    const fields = within(form());

    await user.click(fields.getByRole('button', { name: 'Agregar a la lista' }));

    expect(await fields.findByText('Escribe el ingrediente.')).toBeInTheDocument();
    expect(fields.getByText('Escribe una cantidad.')).toBeInTheDocument();
    expect(fields.getByText('Elige o escribe la unidad.')).toBeInTheDocument();
    await waitFor(() =>
      expect(fields.getByRole('combobox', { name: 'Ingrediente' })).toHaveFocus(),
    );
    await user.type(fields.getByRole('combobox', { name: 'Ingrediente' }), 'Sal');
    await user.type(fields.getByLabelText('Cantidad'), '1/0');
    await user.click(fields.getByRole('button', { name: 'Agregar a la lista' }));
    await waitFor(() => expect(fields.getByLabelText('Cantidad')).toHaveFocus());
    expect(readItems(await listItems(ws, plan.uid))).toHaveLength(3);
  });

  it('a product added by hand can be changed', async () => {
    const plan = await omelettePlan();
    await ws.shoppingLists.addManual(plan.uid, {
      ingredient: { name: 'Pimienta' },
      quantity: { num: 50, den: 1 },
      unit: { name: 'Gramo' },
      store: null,
    });
    open(plan.uid);

    await user.click(await screen.findByRole('button', { name: 'Editar: 50 g de pimienta negra' }));

    const editing = screen.getByRole('form', { name: 'Editar producto' });
    const fields = within(editing);
    expect(fields.getByRole('combobox', { name: 'Ingrediente' })).toHaveValue('Pimienta negra');
    expect(fields.getByLabelText('Cantidad')).toHaveValue('50');
    expect(fields.getByRole('combobox', { name: 'Unidad' })).toHaveValue('Gramo');
    await waitFor(() =>
      expect(fields.getByRole('combobox', { name: 'Ingrediente' })).toHaveFocus(),
    );
    await user.clear(fields.getByLabelText('Cantidad'));
    await user.type(fields.getByLabelText('Cantidad'), '100');
    await user.click(fields.getByRole('button', { name: 'Guardar cambios' }));

    expect(
      await screen.findByRole('button', { name: 'Editar: 100 g de pimienta negra' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: 'Agregar a la lista' })).toBeVisible();
    expect(readItems(await listItems(ws, plan.uid))).toContain('100 g de pimienta negra');
  });

  it('deleting a product added by hand can be undone from its notice', async () => {
    const plan = await omelettePlan();
    await ws.shoppingLists.addManual(plan.uid, {
      ingredient: { name: 'Pimienta' },
      quantity: { num: 50, den: 1 },
      unit: { name: 'Gramo' },
      store: null,
    });
    open(plan.uid);

    await user.click(
      await screen.findByRole('button', { name: 'Eliminar: 50 g de pimienta negra' }),
    );

    await waitFor(() =>
      expect(
        screen.queryByRole('button', { name: 'Eliminar: 50 g de pimienta negra' }),
      ).not.toBeInTheDocument(),
    );
    expect(screen.queryByRole('alertdialog', { name: /^¿/ })).not.toBeInTheDocument();
    const toast = await toastWith('Se eliminó 50 g de pimienta negra');
    await user.click(within(toast).getByRole('button', { name: 'Deshacer' }));

    expect(
      await screen.findByRole('button', { name: 'Eliminar: 50 g de pimienta negra' }),
    ).toBeInTheDocument();
  });

  it('a plan that is not on the device says so; one without a list offers to generate it', async () => {
    const view = open('00000000-0000-4000-8000-000000000000');
    expect(await screen.findByText('Este plan ya no está disponible')).toBeInTheDocument();
    view.unmount();

    const plan = await omelettePlan();
    await ws.store.transaction(ws.shoppingLists.tables, (tx) =>
      ws.shoppingLists.removeForPlanWithin(tx, plan.uid),
    );
    open(plan.uid);
    await user.click(await screen.findByRole('button', { name: 'Generar lista' }));

    expect(
      await screen.findByRole('button', { name: 'No lo necesito: 6 piezas de huevo' }),
    ).toBeInTheDocument();
  });
});

describe('validateExtra', () => {
  const empty = { text: '', uid: null };

  it('asks for ingredient, quantity and unit; the store is optional', () => {
    expect(validateExtra({ ingredient: empty, quantity: '', unit: empty, store: empty })).toEqual({
      ingredient: 'Escribe el ingrediente.',
      quantity: 'Escribe una cantidad.',
      unit: 'Elige o escribe la unidad.',
    });
    expect(
      validateExtra({
        ingredient: { text: 'Pimienta', uid: null },
        quantity: '1 1/2',
        unit: { text: 'Gramo', uid: 'u' },
        store: empty,
      }),
    ).toEqual({});
  });
});
