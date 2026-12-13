import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastRegion } from '@/components/ui';
import type * as HooksModule from '@/data/hooks/index';
import { draft, line, type TestWorkspace } from '@/test/harness';
import { createUiState, openUiWorkspace, workspaceOf } from '@/test/ui-workspace';
import { RecipeDetailScreen } from './recipe-detail-screen';
import { RecipesScreen } from './recipes-screen';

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
  usePathname: () => '/recetas/',
}));

vi.mock('next/link', () => ({
  default: ({ href, children, ...props }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

// The sync indicator of the header has its own tests and needs a real controller.
vi.mock('../shell/connected-sync-indicator', () => ({ ConnectedSyncIndicator: () => null }));

const cards = () =>
  screen
    .queryAllByRole('link')
    .filter((link) => link.getAttribute('href')?.startsWith('/recetas/ver/'));
/** What a screen reader says for each card: its text without the decorative parts. */
const cardNames = () =>
  cards().map((card) => {
    const copy = card.cloneNode(true) as HTMLElement;
    for (const hidden of copy.querySelectorAll('[aria-hidden="true"]')) hidden.remove();
    return copy.textContent;
  });

describe('RecipesScreen', () => {
  let ws: TestWorkspace;

  beforeEach(async () => {
    state.current = createUiState();
    ws = await openUiWorkspace(ui());
  });

  afterEach(async () => {
    await ws.store.destroy();
  });

  it('with no recipes: says so and offers to create the first one', async () => {
    render(<RecipesScreen />);

    expect(await screen.findByText('Tu recetario está vacío')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Nueva receta' })).toHaveAttribute(
      'href',
      '/recetas/nueva/',
    );
  });

  it('with six or fewer: shows them all, linked to their page, marking the unsent ones', async () => {
    const first = await ws.recipes.save(draft({ name: 'Guacamole' }));
    await ws.engine.runCycle();
    await ws.recipes.save(draft({ name: 'Salsa verde' }));
    render(<RecipesScreen />);

    await waitFor(() => expect(cards()).toHaveLength(2));
    expect(screen.getByRole('link', { name: 'Guacamole' })).toHaveAttribute(
      'href',
      `/recetas/ver/?id=${first.uid}`,
    );
    expect(
      screen.getByRole('link', { name: 'Salsa verde, pendiente de sincronizar' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Ver todas' })).not.toBeInTheDocument();
  });

  describe('with many recipes', () => {
    beforeEach(async () => {
      for (let index = 1; index <= 30; index += 1) {
        await ws.recipes.save(
          draft({
            name: index === 7 ? 'Pozole rojo' : `Receta ${index}`,
            servings: index,
            durationMinutes: index === 7 ? 180 : index % 2 === 0 ? 20 : null,
            difficulty: index === 7 ? 'hard' : 'easy',
            cost: index % 3 === 0 ? 'high' : 'low',
            mealTypes: index % 2 === 0 ? ['cena'] : ['desayuno'],
          }),
        );
      }
    });

    it('shows six for today, the same ones after coming back, and all on request', async () => {
      const user = userEvent.setup();
      const first = render(<RecipesScreen />);

      expect(await screen.findByRole('heading', { name: 'Para hoy' })).toBeInTheDocument();
      await waitFor(() => expect(cards()).toHaveLength(6));
      const today = cardNames();
      expect(screen.getByText('6 de 30 recetas')).toBeInTheDocument();

      first.unmount();
      render(<RecipesScreen />);
      await waitFor(() => expect(cards()).toHaveLength(6));
      expect(cardNames()).toEqual(today);

      await user.click(screen.getByRole('button', { name: 'Ver todas' }));
      expect(cards()).toHaveLength(18);
      expect(screen.getByText('Mostrando 18 de 30 recetas')).toBeInTheDocument();
    });

    it('loads more on request, moving focus to the first new card and announcing it', async () => {
      const user = userEvent.setup();
      render(<RecipesScreen />);
      await user.click(await screen.findByRole('button', { name: 'Ver todas' }));

      await user.click(screen.getByRole('button', { name: 'Cargar más recetas' }));

      expect(cards()).toHaveLength(30);
      await waitFor(() => expect(cards()[18]).toHaveFocus());
      expect(screen.getByText('Se cargaron 12 recetas más')).toBeInTheDocument();
      expect(screen.getByText('Ya viste todas las recetas')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Cargar más recetas' })).not.toBeInTheDocument();
    });

    it('filters by name at once, ignoring case and accents', async () => {
      const user = userEvent.setup();
      render(<RecipesScreen />);
      await screen.findByRole('heading', { name: 'Para hoy' });

      await user.type(screen.getByLabelText(/Buscar por nombre/), 'POZOLÉ');

      expect(cardNames()).toEqual(['Pozole rojo, pendiente de sincronizar']);
      expect(screen.getByText('1 receta')).toBeInTheDocument();
      expect(
        screen.getByRole('button', { name: 'Quitar filtro: Nombre: «POZOLÉ»' }),
      ).toBeInTheDocument();
    });

    it('filters by meal type, difficulty, cost and ranges from the dialog', async () => {
      const user = userEvent.setup();
      render(<RecipesScreen />);
      await screen.findByRole('heading', { name: 'Para hoy' });

      await user.click(screen.getByRole('button', { name: 'Filtros' }));
      const dialog = await screen.findByRole('dialog', { name: 'Filtros' });
      await user.click(within(dialog).getByRole('checkbox', { name: 'Cena' }));
      expect(screen.getByText('15 recetas')).toBeInTheDocument();
      await user.click(within(dialog).getByRole('checkbox', { name: '$$$ Alto' }));
      // Even numbers that are multiples of three: 6, 12, 18, 24, 30.
      expect(screen.getByText('5 recetas')).toBeInTheDocument();
      const servings = within(dialog).getByRole('group', { name: 'Raciones' });
      await user.type(within(servings).getByRole('textbox', { name: /Desde/ }), '12');
      await user.type(within(servings).getByRole('textbox', { name: /Hasta/ }), '24');
      await user.click(within(dialog).getByRole('button', { name: 'Ver recetas' }));

      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      expect(
        cardNames()
          .map((name) => name?.replace(', pendiente de sincronizar', ''))
          .sort(),
      ).toEqual(['Receta 12', 'Receta 18', 'Receta 24']);
      expect(screen.getByRole('button', { name: 'Filtros · 3' })).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'Quitar filtro: Costo: alto' }));
      expect(screen.getByText('7 recetas')).toBeInTheDocument();
    });

    it('filters by duration, leaving out recipes without one', async () => {
      const user = userEvent.setup();
      render(<RecipesScreen />);
      await screen.findByRole('heading', { name: 'Para hoy' });

      await user.click(screen.getByRole('button', { name: 'Filtros' }));
      const dialog = await screen.findByRole('dialog', { name: 'Filtros' });
      const duration = within(dialog).getByRole('group', { name: 'Duración en minutos' });
      await user.type(within(duration).getByRole('textbox', { name: /Desde/ }), '60');
      await user.tab();

      expect(screen.getByText('1 receta')).toBeInTheDocument();
      await user.click(within(dialog).getByRole('checkbox', { name: 'Difícil' }));
      expect(screen.getByText('1 receta')).toBeInTheDocument();
    });

    it('with no matches: says so and clears the filters in one step', async () => {
      const user = userEvent.setup();
      render(<RecipesScreen />);
      await screen.findByRole('heading', { name: 'Para hoy' });

      await user.type(screen.getByLabelText(/Buscar por nombre/), 'zzz');

      expect(screen.getByText('Ninguna receta coincide')).toBeInTheDocument();
      expect(cards()).toHaveLength(0);
      const empty = screen.getByText('Ninguna receta coincide').parentElement as HTMLElement;
      await user.click(within(empty).getByRole('button', { name: 'Limpiar filtros' }));

      expect(screen.getByLabelText(/Buscar por nombre/)).toHaveValue('');
      await waitFor(() => expect(cards()).toHaveLength(6));
    });
  });
});

describe('RecipeDetailScreen', () => {
  let ws: TestWorkspace;

  beforeEach(async () => {
    state.current = createUiState();
    ws = await openUiWorkspace(ui());
  });

  afterEach(async () => {
    await ws.store.destroy();
  });

  it('shows the recipe: facts, ingredients as typed with their unit and store, numbered steps', async () => {
    const saved = await ws.recipes.save(
      draft({
        name: 'Guacamole',
        visibility: 'public',
        durationMinutes: 75,
        difficulty: 'easy',
        cost: 'low',
        ingredients: [line('Aguacate', '1 1/2', 'Taza', 'Mercado'), line('Sal', '1', 'Pizca')],
        steps: [{ text: 'Machaca.' }, { text: 'Sirve.' }],
      }),
    );
    ui().search = new URLSearchParams({ id: saved.uid });
    render(<RecipeDetailScreen />);

    expect(await screen.findByRole('heading', { level: 1, name: 'Guacamole' })).toBeInTheDocument();
    expect(screen.getByText('Pública')).toBeInTheDocument();
    expect(screen.getByText('Pendiente de sincronizar')).toBeInTheDocument();
    expect(screen.getByText('1 h 15 min')).toBeInTheDocument();
    expect(screen.getByText('Fácil')).toBeInTheDocument();
    expect(screen.getByText('$ Económico')).toBeInTheDocument();
    expect(await screen.findByText('Cena')).toBeInTheDocument();

    const ingredients = within(screen.getByRole('region', { name: 'Ingredientes' })).getAllByRole(
      'listitem',
    );
    expect(ingredients[0]).toHaveTextContent('1 1/2 tazas');
    expect(ingredients[0]).toHaveTextContent('Aguacate');
    await waitFor(() => expect(ingredients[0]).toHaveTextContent('Dónde comprar: Mercado'));
    expect(ingredients[1]).toHaveTextContent('1 pizca');
    expect(ingredients[1]).not.toHaveTextContent('Dónde comprar');

    const steps = within(screen.getByRole('region', { name: 'Preparación' })).getAllByRole(
      'listitem',
    );
    expect(steps.map((step) => step.textContent)).toEqual(['1Paso 1: Machaca.', '2Paso 2: Sirve.']);
    expect(screen.getByRole('link', { name: 'Editar' })).toHaveAttribute(
      'href',
      `/recetas/editar/?id=${saved.uid}`,
    );
  });

  it('deletes after a confirmation that names the recipe', async () => {
    const user = userEvent.setup();
    const saved = await ws.recipes.save(draft({ name: 'Guacamole' }));
    await ws.engine.runCycle();
    ui().search = new URLSearchParams({ id: saved.uid });
    render(
      <>
        <RecipeDetailScreen />
        <ToastRegion />
      </>,
    );

    await user.click(await screen.findByRole('button', { name: 'Eliminar' }));
    const dialog = await screen.findByRole('alertdialog', { name: '¿Eliminar «Guacamole»?' });
    expect(within(dialog).getByRole('button', { name: 'Cancelar' })).toHaveFocus();
    await user.click(within(dialog).getByRole('button', { name: 'Eliminar receta' }));

    await waitFor(() => expect(ui().router.replace).toHaveBeenCalledWith('/recetas/'));
    expect(await ws.recipes.list()).toEqual([]);
    expect(await ws.outbox()).toMatchObject([{ type: 'delete', uid: saved.uid }]);
  });

  it('a recipe of another person has no edit or delete', async () => {
    const saved = await ws.recipes.save(draft({ name: 'Mole de olla' }));
    await ws.store.put('recipes', {
      ...saved,
      isOwner: false,
      owner: { username: 'beto' },
      syncState: 'synced',
    });
    ui().search = new URLSearchParams({ id: saved.uid });
    render(<RecipeDetailScreen />);

    expect(await screen.findByText('De beto')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Editar' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Eliminar' })).not.toBeInTheDocument();
  });

  it('says the recipe is not available when it does not exist or was deleted', async () => {
    ui().search = new URLSearchParams({ id: 'no-such-recipe' });
    render(<RecipeDetailScreen />);

    expect(await screen.findByText('Esta receta ya no está disponible')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Ver mis recetas' })).toHaveAttribute(
      'href',
      '/recetas/',
    );
  });
});
