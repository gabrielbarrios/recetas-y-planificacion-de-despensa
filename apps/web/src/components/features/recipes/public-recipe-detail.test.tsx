import type { Recipe } from '@despensa/types';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastRegion } from '@/components/ui';
import type * as HooksModule from '@/data/hooks/index';
import { errorResponse } from '@/test/fake-server';
import { draft, type TestWorkspace } from '@/test/harness';
import { createUiState, openUiWorkspace, workspaceOf } from '@/test/ui-workspace';
import { SavedRecipesNotices } from '../shell/saved-recipes-notices';
import { RecipeDetailScreen } from './recipe-detail-screen';
import { RecipesScreen } from './recipes-screen';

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
  usePathname: () => '/recetas/ver/',
}));

vi.mock('next/link', () => ({
  default: ({ href, children, ...props }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

vi.mock('../shell/connected-sync-indicator', () => ({ ConnectedSyncIndicator: () => null }));

const OFFLINE = { connected: false, serverReachable: false };
const QUESTION = '¿Quitar «Mole de olla» de tus guardadas?';

function renderDetail(uid: string, from?: 'buscar') {
  ui().search = new URLSearchParams(from ? { id: uid, from } : { id: uid });
  return render(
    <>
      <RecipeDetailScreen />
      <ToastRegion />
    </>,
  );
}

describe('detail of a recipe of somebody else', { timeout: 20_000 }, () => {
  let ws: TestWorkspace;
  let mole: Recipe;

  beforeEach(async () => {
    state.current = createUiState();
    ws = await openUiWorkspace(ui());
    mole = ws.server.publishForeign({
      name: 'Mole de olla',
      owner: { username: 'lucia' },
      steps: [{ text: 'Cuece la carne.' }, { text: 'Agrega las verduras.' }],
    });
  });

  afterEach(async () => {
    await ws.store.destroy();
  });

  it('online: asks the API and shows the recipe with its author, without stores or editing', async () => {
    renderDetail(mole.uid, 'buscar');

    expect(await screen.findByRole('heading', { level: 1, name: 'Mole de olla' })).toBeVisible();
    expect(ws.server.callsTo('GET', `/recipes/${mole.uid}`)).toHaveLength(1);
    expect(screen.getByText('De lucia')).toBeInTheDocument();
    expect(screen.getByText('Pública')).toBeInTheDocument();
    expect(screen.getByText('Cuece la carne.')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Ingredientes' })).toBeInTheDocument();
    expect(screen.queryByText('Dónde comprar:')).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Editar' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Eliminar' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Buscar' })).toHaveAttribute('href', '/buscar/');
  });

  it('"Guardar receta" saves on the device and queues it; focus stays on the button', async () => {
    const user = userEvent.setup();
    renderDetail(mole.uid, 'buscar');

    const button = await screen.findByRole('button', { name: 'Guardar receta' });
    button.focus();
    await user.keyboard('{Enter}');

    expect(await screen.findByText('Guardada en tus recetas')).toBeInTheDocument();
    const swapped = await screen.findByRole('button', { name: 'Quitar de guardadas' });
    expect(swapped).toHaveFocus();
    expect(screen.getByText('Guardada')).toBeInTheDocument();
    expect(screen.getByText('Pendiente de sincronizar')).toBeInTheDocument();
    expect((await ws.savedRecipes.listSaved()).map((item) => item.name)).toEqual(['Mole de olla']);
    expect(await ws.outbox()).toMatchObject([
      { entity: 'saved-recipe', type: 'upsert', payload: { recipeUid: mole.uid } },
    ]);
    // The screen itself sent nothing: the sync engine will.
    expect(ws.server.callsTo('PUT', '/saved-recipes/')).toEqual([]);
  });

  it('"Quitar de guardadas" asks first, then takes it out and offers to save it again', async () => {
    const user = userEvent.setup();
    await ws.savedRecipes.save(mole);
    await ws.engine.runCycle();
    renderDetail(mole.uid);

    await user.click(await screen.findByRole('button', { name: 'Quitar de guardadas' }));
    const dialog = await screen.findByRole('alertdialog', { name: QUESTION });
    expect(within(dialog).getByRole('button', { name: 'Cancelar' })).toHaveFocus();
    expect(dialog).toHaveTextContent('La receta original no se elimina.');
    await user.click(within(dialog).getByRole('button', { name: 'Quitar de guardadas' }));

    expect(await screen.findByText('Quitada de tus guardadas')).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Guardar receta' })).toBeInTheDocument();
    expect(await ws.savedRecipes.listSaved()).toEqual([]);
    expect(await ws.outbox()).toMatchObject([{ entity: 'saved-recipe', type: 'delete' }]);
    // Online the recipe is still readable, so the screen stays.
    expect(ui().router.replace).not.toHaveBeenCalled();
  });

  it('cancelling the question changes nothing', async () => {
    const user = userEvent.setup();
    await ws.savedRecipes.save(mole);
    renderDetail(mole.uid);

    await user.click(await screen.findByRole('button', { name: 'Quitar de guardadas' }));
    const dialog = await screen.findByRole('alertdialog', { name: QUESTION });
    await user.click(within(dialog).getByRole('button', { name: 'Cancelar' }));

    await waitFor(() =>
      expect(screen.queryByRole('alertdialog', { name: QUESTION })).not.toBeInTheDocument(),
    );
    expect(await ws.savedRecipes.listSaved()).toHaveLength(1);
  });

  it('offline: a saved recipe opens from its copy, with nothing asked', async () => {
    await ws.savedRecipes.save(mole);
    ui().network = OFFLINE;
    renderDetail(mole.uid);

    expect(await screen.findByRole('heading', { level: 1, name: 'Mole de olla' })).toBeVisible();
    expect(screen.getByText('Agrega las verduras.')).toBeInTheDocument();
    expect(screen.getByText('De lucia')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Quitar de guardadas' })).toBeInTheDocument();
    expect(ws.server.callsTo('GET', '/recipes/')).toEqual([]);
    expect(screen.getByRole('link', { name: 'Recetas' })).toHaveAttribute('href', '/recetas/');
  });

  it('offline: taking it out goes back to the list', async () => {
    const user = userEvent.setup();
    await ws.savedRecipes.save(mole);
    ui().network = OFFLINE;
    renderDetail(mole.uid);

    await user.click(await screen.findByRole('button', { name: 'Quitar de guardadas' }));
    const dialog = await screen.findByRole('alertdialog', { name: QUESTION });
    await user.click(within(dialog).getByRole('button', { name: 'Quitar de guardadas' }));

    await waitFor(() => expect(ui().router.replace).toHaveBeenCalledWith('/recetas/'));
    expect(await ws.savedRecipes.listSaved()).toEqual([]);
    // Nothing was sent, so nothing is queued: the save was cancelled.
    expect(await ws.outbox()).toEqual([]);
    expect(screen.queryByText('Esta receta no está en este dispositivo')).not.toBeInTheDocument();
  });

  it('offline and not saved: says a connection is needed', async () => {
    ui().network = OFFLINE;
    renderDetail(mole.uid, 'buscar');

    expect(await screen.findByText('Esta receta no está en este dispositivo')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Ir a mis recetas' })).toHaveAttribute(
      'href',
      '/recetas/',
    );
  });

  it('a saved recipe is refreshed with what the server has now', async () => {
    await ws.savedRecipes.save(mole);
    ws.server.updateForeign(mole.uid, { name: 'Mole de olla con elote' });
    renderDetail(mole.uid);

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Mole de olla con elote' }),
    ).toBeVisible();
    await waitFor(async () =>
      expect((await ws.savedRecipes.listSaved())[0]?.name).toBe('Mole de olla con elote'),
    );
  });

  it('a recipe that stopped being public: only the notice and a way back', async () => {
    ws.server.hideForeign(mole.uid);
    renderDetail(mole.uid, 'buscar');

    expect(await screen.findByText('Esta receta ya no está disponible')).toBeInTheDocument();
    expect(
      screen.getByText(/Puede que se haya eliminado o que su autor la haya hecho privada\./),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Volver a Buscar' })).toHaveAttribute(
      'href',
      '/buscar/',
    );
    expect(screen.queryByRole('button', { name: 'Guardar receta' })).not.toBeInTheDocument();
  });

  it('a saved one that stopped being public: the notice and "Quitar de guardadas"', async () => {
    const user = userEvent.setup();
    await ws.savedRecipes.save(mole);
    await ws.engine.runCycle();
    ws.server.hideForeign(mole.uid);
    renderDetail(mole.uid);

    expect(await screen.findByText('Esta receta ya no está disponible')).toBeInTheDocument();
    expect(screen.getByText(/«Mole de olla» ya no se puede ver\./)).toBeInTheDocument();
    expect(screen.queryByText('Cuece la carne.')).not.toBeInTheDocument();
    // Its content leaves the device as soon as the server says so.
    await waitFor(async () =>
      expect((await ws.savedRecipes.listSaved())[0]).toMatchObject({
        unavailable: true,
        steps: [],
      }),
    );

    await user.click(screen.getByRole('button', { name: 'Quitar de guardadas' }));

    await waitFor(() => expect(ui().router.replace).toHaveBeenCalledWith('/recetas/'));
    expect(await ws.savedRecipes.listSaved()).toEqual([]);
    expect(await ws.outbox()).toMatchObject([{ entity: 'saved-recipe', type: 'delete' }]);
  });

  it('offline, a recipe already known to be unavailable shows the notice, not old content', async () => {
    await ws.savedRecipes.save(mole);
    await ws.engine.runCycle();
    ws.server.hideForeign(mole.uid);
    await ws.refreshSaved();
    ui().network = OFFLINE;
    renderDetail(mole.uid);

    expect(await screen.findByText('Esta receta ya no está disponible')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Quitar de guardadas' })).toBeInTheDocument();
  });

  it('when the server fails: explains it and retries on request', async () => {
    const user = userEvent.setup();
    ws.server.intercept(() => errorResponse(500, 'INTERNAL_ERROR', 'Error'));
    renderDetail(mole.uid);

    // Toasts of earlier tests are alerts too, so it is found by its text.
    const alert = (
      await screen.findByText(/Algo salió mal de nuestro lado\./)
    ).closest<HTMLElement>('[role="alert"]');
    if (!alert) throw new Error('The error is not announced as an alert.');

    ws.server.intercept(null);
    await user.click(within(alert).getByRole('button', { name: 'Reintentar' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Mole de olla' })).toBeVisible();
  });

  it('one of the user own recipes still opens its normal page, with edit and delete', async () => {
    const own = await ws.recipes.save(draft({ name: 'Guacamole', visibility: 'public' }));
    renderDetail(own.uid, 'buscar');

    expect(await screen.findByRole('link', { name: 'Editar' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Guardar receta' })).not.toBeInTheDocument();
    expect(ws.server.callsTo('GET', '/recipes/')).toEqual([]);
  });
});

describe('Recetas with saved recipes', { timeout: 20_000 }, () => {
  let ws: TestWorkspace;

  const cardNames = () =>
    screen
      .queryAllByRole('link')
      .filter((link) => link.getAttribute('href')?.startsWith('/recetas/ver/'))
      .map((card) => {
        const copy = card.cloneNode(true) as HTMLElement;
        for (const hidden of copy.querySelectorAll('[aria-hidden="true"]')) hidden.remove();
        return copy.textContent;
      });

  beforeEach(async () => {
    state.current = createUiState();
    ws = await openUiWorkspace(ui());
  });

  afterEach(async () => {
    await ws.store.destroy();
  });

  it('lists own and saved recipes together, the saved ones marked in words', async () => {
    const saved = ws.server.publishForeign({ name: 'Mole de olla' });
    await ws.recipes.save(draft({ name: 'Guacamole' }));
    await ws.engine.runCycle();
    await ws.savedRecipes.save(saved);
    await ws.engine.runCycle();
    render(<RecipesScreen />);

    await waitFor(() =>
      expect(cardNames().sort()).toEqual(['Guacamole', 'Mole de olla, guardada de otra persona']),
    );
    const card = screen.getByRole('link', { name: 'Mole de olla, guardada de otra persona' });
    expect(card).toHaveAttribute('href', `/recetas/ver/?id=${saved.uid}`);
    expect(card.querySelector('[title="Guardada de otra persona"]')).not.toBeNull();
    expect(screen.getByText('2 recetas')).toBeInTheDocument();
  });

  it('with only saved recipes the section is not empty', async () => {
    await ws.savedRecipes.save(ws.server.publishForeign({ name: 'Mole de olla' }));
    render(<RecipesScreen />);

    await waitFor(() => expect(cardNames()).toHaveLength(1));
    expect(screen.queryByText('Tu recetario está vacío')).not.toBeInTheDocument();
  });

  it('with nothing at all: offers to create one or to look for recipes of others', async () => {
    render(<RecipesScreen />);

    expect(await screen.findByText('Tu recetario está vacío')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Buscar recetas' })).toHaveAttribute(
      'href',
      '/buscar/',
    );
  });

  it('filters apply to saved recipes too', async () => {
    const user = userEvent.setup();
    await ws.recipes.save(draft({ name: 'Guacamole' }));
    await ws.savedRecipes.save(ws.server.publishForeign({ name: 'Mole de olla' }));
    await ws.savedRecipes.save(ws.server.publishForeign({ name: 'Tinga' }));
    render(<RecipesScreen />);
    await waitFor(() => expect(cardNames()).toHaveLength(3));

    await user.type(screen.getByLabelText(/Buscar por nombre/), 'tinga');

    await waitFor(() =>
      expect(cardNames()).toEqual(['Tinga, guardada de otra persona, pendiente de sincronizar']),
    );
  });

  it('the six of the day mix own and saved recipes', async () => {
    for (let index = 1; index <= 2; index += 1) {
      await ws.recipes.save(draft({ name: `Propia ${index}` }));
    }
    for (let index = 1; index <= 8; index += 1) {
      await ws.savedRecipes.save(ws.server.publishForeign({ name: `Ajena ${index}` }));
    }
    render(<RecipesScreen />);

    expect(await screen.findByRole('heading', { name: 'Para hoy' })).toBeInTheDocument();
    await waitFor(() => expect(cardNames()).toHaveLength(6));
    // Ten candidates and only two are the user's: at least four are saved ones.
    expect(
      cardNames().filter((name) => name?.includes('guardada de otra persona')).length,
    ).toBeGreaterThanOrEqual(4);
    expect(screen.getByText('6 de 10 recetas')).toBeInTheDocument();
  });

  it('a saved recipe that stopped being available is marked in words and the user is told', async () => {
    const mole = ws.server.publishForeign({ name: 'Mole de olla' });
    await ws.savedRecipes.save(mole);
    await ws.engine.runCycle();
    render(
      <>
        <RecipesScreen />
        <SavedRecipesNotices />
        <ToastRegion />
      </>,
    );
    await waitFor(() => expect(cardNames()).toHaveLength(1));

    ws.server.hideForeign(mole.uid);
    await ws.refreshSaved();

    expect(
      await screen.findByText(
        '«Mole de olla» ya no está disponible. Su autor la eliminó o la hizo privada.',
      ),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(cardNames()).toEqual(['Mole de olla, guardada de otra persona, ya no disponible']),
    );
    expect(screen.getByText('No disponible')).toBeInTheDocument();
    // Told once: the notice does not come back on the next visit.
    await waitFor(async () =>
      expect(await ws.store.get('meta', 'savedRecipes.unavailable')).toBeUndefined(),
    );
  });
});
