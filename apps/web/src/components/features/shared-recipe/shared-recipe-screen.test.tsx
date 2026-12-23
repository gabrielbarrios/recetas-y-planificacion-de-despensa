import type { Recipe } from '@despensa/types';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastRegion } from '@/components/ui';
import type { SessionState } from '@/data';
import type * as HooksModule from '@/data/hooks/index';
import { errorResponse } from '@/test/fake-server';
import { draft, line, type TestWorkspace } from '@/test/harness';
import { createUiState, openUiWorkspace, workspaceOf } from '@/test/ui-workspace';
import { SHARED_RECIPE_UNAVAILABLE_TITLE, SharedRecipeScreen } from './shared-recipe-screen';

const state = vi.hoisted(() => ({ current: null as unknown, signedIn: false }));
const ui = () => state.current as ReturnType<typeof createUiState>;

vi.mock('@/data/hooks/index', async (importOriginal) => ({
  ...(await importOriginal<typeof HooksModule>()),
  useSessionState: (): SessionState =>
    state.signedIn
      ? { status: 'ready', workspace: workspaceOf(ui()) }
      : { status: 'guest', notice: null },
  useWorkspace: () => workspaceOf(ui()),
  useNetwork: () => ui().network,
}));

vi.mock('@/data/services', () => ({
  getServices: () => ({ sharedRecipes: ui().ws?.sharedRecipes }),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ui().router,
  useSearchParams: () => ui().search,
  usePathname: () => '/receta-compartida/',
}));

vi.mock('next/link', () => ({
  default: ({ href, children, ...props }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

const OFFLINE = { connected: false, serverReachable: false };
const ONLINE = { connected: true, serverReachable: true };

function renderPage(token: string) {
  ui().search = new URLSearchParams({ t: token });
  return render(
    <>
      <SharedRecipeScreen />
      <ToastRegion />
    </>,
  );
}

describe('/receta-compartida/', { timeout: 20_000 }, () => {
  let ws: TestWorkspace;
  let user: ReturnType<typeof userEvent.setup>;
  let mole: Recipe;
  let token: string;

  beforeEach(async () => {
    state.current = createUiState();
    state.signedIn = false;
    ws = await openUiWorkspace(ui());
    user = userEvent.setup();
    mole = ws.server.publishForeign({
      name: 'Mole de olla',
      visibility: 'private',
      owner: { username: 'lucia' },
      steps: [{ text: 'Cuece la carne.' }],
    });
    token = ws.server.shareForeignRecipe(mole.uid);
  });

  afterEach(async () => {
    await ws.store.destroy();
  });

  describe('without an account', () => {
    beforeEach(() => {
      ws.api.setAccessToken(null);
    });

    it('shows the whole recipe with its author, without a session and without stores', async () => {
      renderPage(token);

      expect(await screen.findByRole('heading', { level: 1, name: 'Mole de olla' })).toBeVisible();
      expect(screen.getByText('Receta de @lucia')).toBeInTheDocument();
      expect(screen.getByRole('heading', { name: 'Ingredientes' })).toBeInTheDocument();
      expect(screen.getByText('Cuece la carne.')).toBeInTheDocument();
      expect(screen.getByText('Comida')).toBeInTheDocument();
      expect(screen.queryByText('Dónde comprar:')).not.toBeInTheDocument();
      const [call] = ws.server.callsTo('GET', `/shared-recipes/${token}`);
      expect(call?.headers.get('Authorization')).toBeNull();
    });

    it('"Guardar en mis recetas" leads to login and back to this page', async () => {
      renderPage(token);

      await user.click(await screen.findByRole('button', { name: 'Guardar en mis recetas' }));

      expect(ui().router.push).toHaveBeenCalledWith(
        `/login/?next=${encodeURIComponent(`/receta-compartida/?t=${token}`)}`,
      );
      expect(ws.server.callsTo('POST', '/shared-recipes/')).toEqual([]);
    });
  });

  describe('signed in', () => {
    beforeEach(() => {
      state.signedIn = true;
    });

    it('asks with the session, saves a copy and leads to it', async () => {
      renderPage(token);
      const save = await screen.findByRole('button', { name: 'Guardar en mis recetas' });
      const [call] = ws.server.callsTo('GET', `/shared-recipes/${token}`);
      expect(call?.headers.get('Authorization')).toBe(`Bearer ${ws.server.validToken}`);

      await user.click(save);

      const link = await screen.findByRole('link', { name: 'Ver mi copia' });
      const [copy] = await ws.recipes.list();
      expect(copy).toMatchObject({ name: 'Mole de olla', isOwner: true });
      expect(link).toHaveAttribute('href', `/recetas/ver/?id=${copy?.uid}`);
      await waitFor(() => expect(link).toHaveFocus());
      expect(await screen.findByText('Guardaste una copia en tus recetas')).toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: 'Guardar en mis recetas' }),
      ).not.toBeInTheDocument();
    });

    it('a user who already has a copy goes straight to it', async () => {
      const copy = await ws.recipeCopies.save(mole);
      renderPage(token);

      const link = await screen.findByRole('link', { name: 'Ver mi copia' });
      expect(link).toHaveAttribute('href', `/recetas/ver/?id=${copy.uid}`);
      expect(
        screen.queryByRole('button', { name: 'Guardar en mis recetas' }),
      ).not.toBeInTheDocument();
    });

    it('a failed save says why and keeps the button', async () => {
      ws.server.intercept((call, proceed) =>
        call.method === 'POST' ? errorResponse(404, 'NOT_FOUND', 'No existe.') : proceed(),
      );
      renderPage(token);

      await user.click(await screen.findByRole('button', { name: 'Guardar en mis recetas' }));

      expect(await screen.findByText(/Este enlace ya no está disponible:/)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Guardar en mis recetas' })).toBeInTheDocument();
    });

    it('the owner sees it is theirs, with a way to it and nothing to save', async () => {
      const own = await ws.recipes.save(
        draft({ name: 'Guacamole', ingredients: [line('Aguacate', '2', 'Pieza', 'Mercado')] }),
      );
      await ws.engine.runCycle();
      const stored = await ws.recipes.get(own.uid);
      if (!stored) throw new Error('No recipe');
      const share = await ws.recipeSharing.share(stored);
      renderPage(share.token);

      expect(await screen.findByRole('heading', { level: 1, name: 'Guacamole' })).toBeVisible();
      expect(screen.getByText(/Esta es tu receta\./)).toBeInTheDocument();
      expect(screen.getByRole('link', { name: 'Ir a mi receta' })).toHaveAttribute(
        'href',
        `/recetas/ver/?id=${own.uid}`,
      );
      expect(
        screen.queryByRole('button', { name: 'Guardar en mis recetas' }),
      ).not.toBeInTheDocument();
      // As the others see it: no places to buy.
      expect(screen.queryByText('Mercado')).not.toBeInTheDocument();
    });
  });

  it('a revoked link: says it is no longer available', async () => {
    ws.server.revokeForeignRecipe(token);
    renderPage(token);

    expect(
      await screen.findByRole('heading', { level: 1, name: SHARED_RECIPE_UNAVAILABLE_TITLE }),
    ).toBeVisible();
    expect(screen.getByRole('heading', { name: 'No encontramos esta receta' })).toBeVisible();
    expect(screen.getByRole('link', { name: 'Ir a Despensa' })).toHaveAttribute('href', '/');
  });

  it('a malformed link: unavailable without asking the server', async () => {
    renderPage('no-es-un-token');

    expect(
      await screen.findByRole('heading', { level: 1, name: SHARED_RECIPE_UNAVAILABLE_TITLE }),
    ).toBeVisible();
    expect(ws.server.callsTo('GET', '/shared-recipes/')).toEqual([]);
  });

  it('offline: says so and loads it once retried with a connection', async () => {
    ui().network = OFFLINE;
    const { rerender } = renderPage(token);

    expect(await screen.findByRole('heading', { name: 'Sin conexión' })).toBeVisible();
    expect(screen.getByRole('heading', { level: 1, name: 'Receta compartida' })).toBeVisible();
    expect(ws.server.callsTo('GET', '/shared-recipes/')).toEqual([]);

    ui().network = ONLINE;
    rerender(
      <>
        <SharedRecipeScreen />
        <ToastRegion />
      </>,
    );
    expect(await screen.findByRole('heading', { level: 1, name: 'Mole de olla' })).toBeVisible();
  });

  it('a lost answer counts as offline, and "Reintentar" asks again', async () => {
    let fail = true;
    ws.server.intercept((_call, proceed) => {
      if (!fail) return proceed();
      throw new TypeError('Failed to fetch');
    });
    renderPage(token);

    expect(await screen.findByRole('heading', { name: 'Sin conexión' })).toBeVisible();
    fail = false;
    await user.click(screen.getByRole('button', { name: 'Reintentar' }));

    expect(await screen.findByRole('heading', { level: 1, name: 'Mole de olla' })).toBeVisible();
  });

  it('a server error: an alert with "Reintentar"', async () => {
    let fail = true;
    ws.server.intercept((_call, proceed) =>
      fail ? errorResponse(500, 'INTERNAL_ERROR', 'Falló.') : proceed(),
    );
    renderPage(token);

    expect(await screen.findByText(/Algo salió mal de nuestro lado\./)).toBeInTheDocument();
    fail = false;
    await user.click(screen.getByRole('button', { name: 'Reintentar' }));

    expect(await screen.findByRole('heading', { level: 1, name: 'Mole de olla' })).toBeVisible();
  });
});
