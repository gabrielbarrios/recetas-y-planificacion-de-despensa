import type { Recipe } from '@despensa/types';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastRegion } from '@/components/ui';
import type * as HooksModule from '@/data/hooks/index';
import { errorResponse } from '@/test/fake-server';
import { NetworkError } from '@/data';
import { draft, type TestWorkspace } from '@/test/harness';
import { createUiState, openUiWorkspace, workspaceOf } from '@/test/ui-workspace';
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

  it('"Guardar receta" asks the server for a copy, stores it as the user own and leads to it', async () => {
    const user = userEvent.setup();
    renderDetail(mole.uid, 'buscar');

    const button = await screen.findByRole('button', { name: 'Guardar receta' });
    expect(screen.getByText(/No incluye dónde comprar cada ingrediente\./)).toBeInTheDocument();
    button.focus();
    await user.keyboard('{Enter}');

    expect(await screen.findByText('Guardaste una copia en tus recetas')).toBeInTheDocument();
    const link = await screen.findByRole('link', { name: 'Ver mi copia' });
    await waitFor(() => expect(link).toHaveFocus());
    expect(screen.queryByRole('button', { name: 'Guardar receta' })).not.toBeInTheDocument();
    expect(screen.getByText('Guardada')).toBeInTheDocument();

    const [call] = ws.server.callsTo('POST', `/recipes/${mole.uid}/copies`);
    expect(call?.headers.get('Idempotency-Key')).toBeTruthy();
    const copyUid = (call?.body as { data: { uid: string } }).data.uid;
    expect(link).toHaveAttribute('href', `/recetas/ver/?id=${copyUid}`);
    expect(await ws.recipes.get(copyUid)).toMatchObject({
      name: 'Mole de olla',
      visibility: 'private',
      isOwner: true,
      syncState: 'synced',
      copiedFrom: { recipeUid: mole.uid, authorName: 'lucia' },
    });
    // Already on the server: nothing is queued.
    expect(await ws.outbox()).toEqual([]);
  });

  it('a save that got no answer is repeated with the same uid and key: one copy', async () => {
    const user = userEvent.setup();
    let first = true;
    ws.server.intercept((call, proceed) => {
      if (call.method === 'POST' && first) {
        first = false;
        // The server made the copy but the answer was lost.
        proceed();
        throw new NetworkError('unreachable');
      }
      return proceed();
    });
    renderDetail(mole.uid);

    await user.click(await screen.findByRole('button', { name: 'Guardar receta' }));
    expect(
      await screen.findByText(/No pudimos guardar la receta: revisa tu conexión/),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Guardar receta' }));

    expect(await screen.findByRole('link', { name: 'Ver mi copia' })).toBeInTheDocument();
    const calls = ws.server.callsTo('POST', `/recipes/${mole.uid}/copies`);
    expect(calls).toHaveLength(2);
    expect(calls[1]?.headers.get('Idempotency-Key')).toBe(calls[0]?.headers.get('Idempotency-Key'));
    expect(calls[1]?.body).toEqual(calls[0]?.body);
    expect((await ws.recipes.list()).filter((recipe) => recipe.copiedFrom)).toHaveLength(1);
  });

  it('a recipe that stopped being public while open: saving explains it', async () => {
    const user = userEvent.setup();
    renderDetail(mole.uid);
    const button = await screen.findByRole('button', { name: 'Guardar receta' });
    ws.server.hideForeign(mole.uid);

    await user.click(button);

    expect(
      await screen.findByText(/Esta receta ya no está disponible: puede que su autor/),
    ).toBeInTheDocument();
    expect(await ws.recipes.list()).toEqual([]);
  });

  it('with a copy already made: no saving again, "Ver mi copia" instead', async () => {
    const copy = await ws.recipeCopies.save(mole);
    renderDetail(mole.uid, 'buscar');

    expect(await screen.findByRole('link', { name: 'Ver mi copia' })).toHaveAttribute(
      'href',
      `/recetas/ver/?id=${copy.uid}`,
    );
    expect(screen.getByText('Guardada')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Guardar receta' })).not.toBeInTheDocument();
  });

  it('a copy made on another device and not synced here: says so, does not offer another', async () => {
    await ws.publicRecipes.copy(mole.uid, crypto.randomUUID(), crypto.randomUUID());
    renderDetail(mole.uid);

    expect(
      await screen.findByText(/Ya guardaste una copia desde otro dispositivo\./),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Guardar receta' })).not.toBeInTheDocument();
  });

  it('offline: says a connection is needed, nothing to save', async () => {
    ui().network = OFFLINE;
    renderDetail(mole.uid, 'buscar');

    expect(await screen.findByText('Esta receta no está en este dispositivo')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Ir a mis recetas' })).toHaveAttribute(
      'href',
      '/recetas/',
    );
    expect(screen.queryByRole('button', { name: 'Guardar receta' })).not.toBeInTheDocument();
    expect(ws.server.callsTo('GET', '/recipes/')).toEqual([]);
  });

  it('offline with a copy: leads to the copy', async () => {
    const copy = await ws.recipeCopies.save(mole);
    ui().network = OFFLINE;
    renderDetail(mole.uid);

    expect(await screen.findByRole('link', { name: 'Ver mi copia' })).toHaveAttribute(
      'href',
      `/recetas/ver/?id=${copy.uid}`,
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

  it('the original gone: the copy stays and the notice leads to it', async () => {
    const copy = await ws.recipeCopies.save(mole);
    ws.server.hideForeign(mole.uid);
    renderDetail(mole.uid);

    expect(await screen.findByText('Esta receta ya no está disponible')).toBeInTheDocument();
    expect(screen.getByText(/Tu copia sigue en tus recetas\./)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Ver mi copia' })).toHaveAttribute(
      'href',
      `/recetas/ver/?id=${copy.uid}`,
    );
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

describe('a copy of somebody else recipe', { timeout: 20_000 }, () => {
  let ws: TestWorkspace;

  beforeEach(async () => {
    state.current = createUiState();
    ws = await openUiWorkspace(ui());
  });

  afterEach(async () => {
    await ws.store.destroy();
  });

  it('opens as one of the user own: author reference, link to the original, editable', async () => {
    const mole = ws.server.publishForeign({ name: 'Mole de olla', owner: { username: 'lucia' } });
    const copy = await ws.recipeCopies.save(mole);
    renderDetail(copy.uid);

    expect(await screen.findByRole('heading', { level: 1, name: 'Mole de olla' })).toBeVisible();
    expect(screen.getByText('Receta de @lucia')).toBeInTheDocument();
    expect(screen.getByText('Privada')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Ver receta original' })).toHaveAttribute(
      'href',
      `/recetas/ver/?id=${mole.uid}`,
    );
    expect(screen.getByRole('link', { name: 'Editar' })).toHaveAttribute(
      'href',
      `/recetas/editar/?id=${copy.uid}`,
    );
    expect(screen.getByRole('button', { name: 'Eliminar' })).toBeInTheDocument();
  });

  it('offline: the reference stays, the link to the original does not', async () => {
    const copy = await ws.recipeCopies.save(ws.server.publishForeign({ name: 'Tinga' }));
    ui().network = OFFLINE;
    renderDetail(copy.uid);

    expect(await screen.findByText('Receta de @lucia')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Ver receta original' })).not.toBeInTheDocument();
  });

  it('editing the copy keeps who it came from', async () => {
    const copy = await ws.recipeCopies.save(ws.server.publishForeign({ name: 'Tinga' }));
    await ws.catalog.seed();
    await ws.recipes.save(draft({ name: 'Tinga de la casa' }), { uid: copy.uid });
    await ws.engine.runCycle();

    expect(await ws.recipes.get(copy.uid)).toMatchObject({
      name: 'Tinga de la casa',
      copiedFrom: { authorName: 'lucia' },
      syncState: 'synced',
    });
    expect(ws.server.records.get(copy.uid)?.data.copiedFrom).toMatchObject({ authorName: 'lucia' });
  });
});

describe('Recetas with copies', { timeout: 20_000 }, () => {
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

  it('lists copies with the user own recipes, saying whose they were', async () => {
    await ws.recipes.save(draft({ name: 'Guacamole' }));
    await ws.engine.runCycle();
    const copy = await ws.recipeCopies.save(ws.server.publishForeign({ name: 'Mole de olla' }));
    render(<RecipesScreen />);

    await waitFor(() =>
      expect(cardNames().sort()).toEqual(['Guacamole', 'Mole de olla, Receta de @lucia']),
    );
    expect(screen.getByRole('link', { name: 'Mole de olla, Receta de @lucia' })).toHaveAttribute(
      'href',
      `/recetas/ver/?id=${copy.uid}`,
    );
    expect(screen.getByText('2 recetas')).toBeInTheDocument();
  });

  it('with nothing at all: offers to create one or to look for recipes of others', async () => {
    render(<RecipesScreen />);

    expect(await screen.findByText('Tu recetario está vacío')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Buscar recetas' })).toHaveAttribute(
      'href',
      '/buscar/',
    );
  });
});

describe('the video of a recipe (TASKS O.4)', { timeout: 20_000 }, () => {
  const WATCH = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';
  let ws: TestWorkspace;

  beforeEach(async () => {
    state.current = createUiState();
    ws = await openUiWorkspace(ui());
  });

  afterEach(async () => {
    await ws.store.destroy();
  });

  it('own recipe: "Ver video" after Preparación opens the player', async () => {
    const user = userEvent.setup();
    const own = await ws.recipes.save(
      draft({ name: 'Guacamole', videoUrl: 'youtu.be/dQw4w9WgXcQ' }),
    );
    renderDetail(own.uid);

    const button = await screen.findByRole('button', { name: 'Ver video' });
    const headings = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);
    expect(headings.slice(-2)).toEqual(['Preparación', 'Video']);
    await user.click(button);

    const dialog = await screen.findByRole('dialog', { name: 'Video de Guacamole' });
    expect(within(dialog).getByTitle('Video de Guacamole en YouTube')).toHaveAttribute(
      'allowfullscreen',
    );
  });

  it('a recipe without video has no button', async () => {
    const own = await ws.recipes.save(draft({ name: 'Guacamole' }));
    renderDetail(own.uid);

    expect(await screen.findByRole('heading', { level: 1, name: 'Guacamole' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Ver video' })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Video' })).not.toBeInTheDocument();
  });

  it('somebody else public recipe shows its video too', async () => {
    const mole = ws.server.publishForeign({ name: 'Mole de olla', videoUrl: WATCH });
    renderDetail(mole.uid, 'buscar');

    expect(await screen.findByRole('button', { name: 'Ver video' })).toBeInTheDocument();
  });

  it('a saved copy keeps the video and shows it', async () => {
    const mole = ws.server.publishForeign({ name: 'Mole de olla', videoUrl: WATCH });
    const copy = await ws.recipeCopies.save(mole);
    expect(copy.videoUrl).toBe(WATCH);
    renderDetail(copy.uid);

    expect(await screen.findByText('Receta de @lucia')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Ver video' })).toBeInTheDocument();
  });

  it('offline: the dialog says the video needs internet', async () => {
    const user = userEvent.setup();
    const own = await ws.recipes.save(draft({ name: 'Guacamole', videoUrl: WATCH }));
    ui().network = OFFLINE;
    renderDetail(own.uid);

    await user.click(await screen.findByRole('button', { name: 'Ver video' }));

    const dialog = await screen.findByRole('dialog', { name: 'Video de Guacamole' });
    expect(
      within(dialog).getByText('El video necesita internet. Conéctate y vuelve a intentarlo.'),
    ).toBeInTheDocument();
    expect(dialog.querySelector('iframe')).toBeNull();
  });
});
