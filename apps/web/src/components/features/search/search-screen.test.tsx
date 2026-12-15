import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as HooksModule from '@/data/hooks/index';
import { errorResponse } from '@/test/fake-server';
import { draft, type TestWorkspace } from '@/test/harness';
import { createUiState, openUiWorkspace, workspaceOf } from '@/test/ui-workspace';
import { SearchScreen } from './search-screen';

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
  usePathname: () => '/buscar/',
}));

vi.mock('next/link', () => ({
  default: ({ href, children, ...props }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

vi.mock('../shell/connected-sync-indicator', () => ({ ConnectedSyncIndicator: () => null }));

const cards = () =>
  screen
    .queryAllByRole('link')
    .filter((link) => link.getAttribute('href')?.startsWith('/recetas/ver/'));
const requests = (ws: TestWorkspace) => ws.server.callsTo('GET', '/recipes/public');
/** The polite region next to the heading of the results. */
const resultCount = () => {
  const heading = screen.getByRole('heading', { level: 2, name: /Para descubrir hoy|Resultados/ });
  const region = heading.parentElement?.querySelector('[role="status"]');
  if (!region) throw new Error('There is no live region for the number of results.');
  return region;
};

describe('SearchScreen', { timeout: 20_000 }, () => {
  let ws: TestWorkspace;

  const publish = (count: number, prefix = 'Receta') => {
    for (let index = 1; index <= count; index += 1) {
      ws.server.publishForeign({ name: `${prefix} ${String(index).padStart(2, '0')}` });
    }
  };

  beforeEach(async () => {
    state.current = createUiState();
    ws = await openUiWorkspace(ui());
  });

  afterEach(async () => {
    ws.publicSearch.dispose();
    await ws.store.destroy();
  });

  it('without a connection: says so, offers Recetas and asks nothing', async () => {
    ui().network = { connected: false, serverReachable: false };
    render(<SearchScreen />);

    expect(screen.getByText('Buscar necesita conexión')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Ir a mis recetas' })).toHaveAttribute(
      'href',
      '/recetas/',
    );
    expect(requests(ws)).toEqual([]);
  });

  it('asks when the connection comes back', async () => {
    publish(2);
    ui().network = { connected: false, serverReachable: false };
    const view = render(<SearchScreen />);

    ui().network = { connected: true, serverReachable: true };
    view.rerender(<SearchScreen />);

    await waitFor(() => expect(cards()).toHaveLength(2));
  });

  it('shows the selection of the day: 18 cards, the count, and a labelled search', async () => {
    publish(40);
    render(<SearchScreen />);

    // Loading is announced, not only drawn.
    expect(screen.getByText('Cargando recetas…')).toBeInTheDocument();
    expect(resultCount()).toHaveTextContent('');

    await waitFor(() => expect(cards()).toHaveLength(18));
    expect(screen.getByRole('heading', { level: 1, name: 'Buscar' })).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { level: 2, name: 'Para descubrir hoy' }),
    ).toBeInTheDocument();
    expect(resultCount()).toHaveTextContent('40 recetas');
    expect(resultCount()).toHaveAttribute('aria-live', 'polite');
    expect(screen.getByText('Mostrando 18 de 40 recetas')).toBeInTheDocument();
    expect(within(screen.getByRole('search')).getByLabelText(/Buscar por nombre/)).toBeVisible();
    expect(screen.getByRole('button', { name: 'Filtros' })).toBeInTheDocument();
    expect(requests(ws)[0]?.query.get('seed')).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('marks the recipes the user has a copy of and the user own ones, in words; others open the public page', async () => {
    const saved = ws.server.publishForeign({ name: 'Mole de olla' });
    const other = ws.server.publishForeign({ name: 'Tinga' });
    // The copy is private: it is not among the results, its original is marked.
    await ws.recipeCopies.save(saved);
    const own = await ws.recipes.save(draft({ name: 'Guacamole', visibility: 'public' }));
    await ws.engine.runCycle();
    render(<SearchScreen />);

    await waitFor(() => expect(cards()).toHaveLength(3));
    expect(
      screen.getByRole('link', { name: 'Mole de olla, guardada en tus recetas' }),
    ).toHaveAttribute('href', `/recetas/ver/?id=${saved.uid}&from=buscar`);
    expect(screen.getByRole('link', { name: 'Tinga' })).toHaveAttribute(
      'href',
      `/recetas/ver/?id=${other.uid}&from=buscar`,
    );
    const mine = screen.getByRole('link', { name: 'Guacamole, receta tuya' });
    expect(mine).toHaveAttribute('href', `/recetas/ver/?id=${own.uid}`);
    // Visible text too, not only an icon or a color.
    expect(within(mine).getByText('Tuya')).toBeInTheDocument();
  });

  it('searches by name as the user types, announcing the number of results', async () => {
    const user = userEvent.setup();
    publish(3);
    ws.server.publishForeign({ name: 'Pozole rojo' });
    render(<SearchScreen />);
    await waitFor(() => expect(cards()).toHaveLength(4));

    await user.type(screen.getByLabelText(/Buscar por nombre/), 'pozole');

    // The wait itself (400 ms in the app, one request per pause) is covered
    // by the tests of the search controller.
    await waitFor(() => expect(requests(ws).at(-1)?.query.get('q')).toBe('pozole'));
    await waitFor(() => expect(cards()).toHaveLength(1));
    expect(screen.getByRole('heading', { level: 2, name: 'Resultados' })).toBeInTheDocument();
    expect(resultCount()).toHaveTextContent('1 receta');
    expect(screen.getByLabelText(/Buscar por nombre/)).toHaveFocus();
  });

  it('Enter sends the search at once', async () => {
    const user = userEvent.setup();
    ws.publicSearch.dispose();
    // A debounce long enough to prove Enter does not wait for it.
    ws = await openUiWorkspace(ui());
    const slow = ws.publicSearch as unknown as { debounceMs: number };
    slow.debounceMs = 60_000;
    ws.server.publishForeign({ name: 'Pozole rojo' });
    ws.server.publishForeign({ name: 'Tinga' });
    render(<SearchScreen />);
    await waitFor(() => expect(cards()).toHaveLength(2));

    await user.type(screen.getByLabelText(/Buscar por nombre/), 'tinga{Enter}');

    await waitFor(() => expect(cards()).toHaveLength(1));
    expect(requests(ws).at(-1)?.query.get('q')).toBe('tinga');
  });

  it('applies the filters of the panel as query parameters and lists them as chips', async () => {
    const user = userEvent.setup();
    ws.server.publishForeign({ name: 'Flan', mealTypes: ['postre'], cost: 'high' });
    ws.server.publishForeign({ name: 'Tinga', mealTypes: ['comida'], cost: 'low' });
    render(<SearchScreen />);
    await waitFor(() => expect(cards()).toHaveLength(2));

    await user.click(screen.getByRole('button', { name: 'Filtros' }));
    const dialog = await screen.findByRole('dialog', { name: 'Filtros' });
    await user.click(within(dialog).getByRole('checkbox', { name: 'Postre' }));
    await user.click(within(dialog).getByRole('button', { name: 'Ver recetas' }));

    await waitFor(() => expect(cards()).toHaveLength(1));
    expect(screen.getByRole('link', { name: 'Flan' })).toBeInTheDocument();
    const last = requests(ws).at(-1);
    expect(last?.query.get('mealTypes')).toBe('postre');
    expect(last?.query.get('seed')).toBeNull();
    expect(screen.getByRole('button', { name: 'Filtros · 1' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Quitar filtro: Postre' }));
    await waitFor(() => expect(cards()).toHaveLength(2));
  });

  it('with no results: says what to do and clears the filters from there', async () => {
    const user = userEvent.setup();
    publish(2);
    render(<SearchScreen />);
    await waitFor(() => expect(cards()).toHaveLength(2));

    await user.type(screen.getByLabelText(/Buscar por nombre/), 'zzz{Enter}');

    expect(
      await screen.findByRole('heading', { name: 'No encontramos recetas con esa búsqueda' }),
    ).toBeInTheDocument();
    expect(resultCount()).toHaveTextContent('No hay recetas con esos filtros');

    await user.click(screen.getByRole('button', { name: 'Quitar filtros' }));
    await waitFor(() => expect(cards()).toHaveLength(2));
    expect(screen.getByLabelText(/Buscar por nombre/)).toHaveValue('');
  });

  it('"Cargar más recetas" adds 18, moves focus to the first new card and announces it', async () => {
    const user = userEvent.setup();
    publish(40);
    render(<SearchScreen />);
    await waitFor(() => expect(cards()).toHaveLength(18));

    const more = screen.getByRole('button', { name: 'Cargar más recetas' });
    more.focus();
    await user.keyboard('{Enter}');

    await waitFor(() => expect(cards()).toHaveLength(36));
    await waitFor(() => expect(cards()[18]).toHaveFocus());
    expect(await screen.findByText('Se cargaron 18 recetas más')).toBeInTheDocument();
    expect(screen.getByText('Mostrando 36 de 40 recetas')).toBeInTheDocument();
    expect(requests(ws).at(-1)?.query.get('page')).toBe('2');

    await user.click(screen.getByRole('button', { name: 'Cargar más recetas' }));

    await waitFor(() => expect(cards()).toHaveLength(40));
    await waitFor(() => expect(cards()[36]).toHaveFocus());
    expect(await screen.findByText('Se cargaron 4 recetas más')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cargar más recetas' })).not.toBeInTheDocument();
    expect(screen.getByText('Ya viste todas las recetas')).toBeInTheDocument();
  });

  it('a page that fails keeps what was shown and can be retried', async () => {
    const user = userEvent.setup();
    publish(30);
    render(<SearchScreen />);
    await waitFor(() => expect(cards()).toHaveLength(18));
    ws.server.intercept(() => errorResponse(500, 'INTERNAL_ERROR', 'Error'));

    await user.click(screen.getByRole('button', { name: 'Cargar más recetas' }));

    expect(await screen.findByText('No se pudieron cargar más recetas.')).toBeInTheDocument();
    expect(cards()).toHaveLength(18);

    ws.server.intercept(null);
    await user.click(screen.getByRole('button', { name: 'Reintentar' }));
    await waitFor(() => expect(cards()).toHaveLength(30));
    expect(screen.queryByText('No se pudieron cargar más recetas.')).not.toBeInTheDocument();
  });

  it('when the search fails: explains it as an alert and retries on request', async () => {
    const user = userEvent.setup();
    publish(2);
    ws.server.intercept(() => {
      throw new TypeError('Failed to fetch');
    });
    render(<SearchScreen />);

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(
      'No pudimos cargar las recetas. Revisa tu conexión e inténtalo de nuevo.',
    );

    ws.server.intercept(null);
    await user.click(within(alert).getByRole('button', { name: 'Reintentar' }));
    await waitFor(() => expect(cards()).toHaveLength(2));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('429: asks to wait the time the server said', async () => {
    ws.server.intercept(() =>
      errorResponse(429, 'RATE_LIMITED', 'Demasiadas peticiones.', undefined, {
        'Retry-After': '30',
      }),
    );
    render(<SearchScreen />);

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Demasiados intentos seguidos. Espera 30 segundos y vuelve a probar.',
    );
  });

  it('coming back from a recipe finds the same results, without asking or moving focus', async () => {
    const user = userEvent.setup();
    publish(40);
    const first = render(<SearchScreen />);
    await waitFor(() => expect(cards()).toHaveLength(18));
    await user.click(screen.getByRole('button', { name: 'Cargar más recetas' }));
    await waitFor(() => expect(cards()).toHaveLength(36));
    const asked = requests(ws).length;
    first.unmount();

    render(<SearchScreen />);

    expect(cards()).toHaveLength(36);
    expect(requests(ws)).toHaveLength(asked);
    expect(document.body).toHaveFocus();
  });
});
