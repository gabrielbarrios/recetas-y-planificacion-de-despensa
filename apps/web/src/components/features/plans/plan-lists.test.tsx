import { addDays, formatPlanDate, localDateKey } from '@despensa/shared';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastRegion } from '@/components/ui';
import type * as HooksModule from '@/data/hooks/index';
import type { TestWorkspace } from '@/test/harness';
import { createUiState, openUiWorkspace, workspaceOf } from '@/test/ui-workspace';
import { HomeScreen, PantryScreen } from './plan-lists';
import { NO_FILTERS, addRecipe, planInput } from './plan-test-support';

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
  usePathname: () => '/',
}));

vi.mock('next/link', () => ({
  default: ({ href, children, ...props }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

vi.mock('../shell/connected-sync-indicator', () => ({ ConnectedSyncIndicator: () => null }));

const today = localDateKey(new Date());
const cardNames = () =>
  screen
    .queryAllByRole('link')
    .filter((link) => link.getAttribute('href')?.startsWith('/despensa/plan/'))
    .map((link) => link.textContent);

describe('Home and Despensa', () => {
  let ws: TestWorkspace;

  const day = (name: string, startDate: string) =>
    ws.plans.accept(planInput({ name, startDate, endDate: startDate }));

  beforeEach(async () => {
    state.current = createUiState();
    ws = await openUiWorkspace(ui());
  });

  afterEach(async () => {
    await ws.store.destroy();
  });

  describe('empty states', () => {
    it('Home without recipes invites to create a recipe first', async () => {
      render(<HomeScreen />);

      expect(await screen.findByText('Todavía no tienes planes')).toBeInTheDocument();
      expect(screen.getByRole('link', { name: 'Crear mi primera receta' })).toHaveAttribute(
        'href',
        '/recetas/nueva/',
      );
      expect(screen.queryByRole('link', { name: 'Crear mi primer plan' })).not.toBeInTheDocument();
    });

    it('Home with recipes invites to create the first plan', async () => {
      await addRecipe(ws, 'Sopa');
      render(<HomeScreen />);

      expect(await screen.findByRole('link', { name: 'Crear mi primer plan' })).toHaveAttribute(
        'href',
        '/despensa/nuevo/',
      );
    });

    it('Home with only past plans says so and points at Despensa', async () => {
      await addRecipe(ws, 'Sopa');
      await day('Plan viejo', addDays(today, -3));
      render(<HomeScreen />);

      expect(await screen.findByText('No tienes planes vigentes')).toBeInTheDocument();
      expect(screen.getByRole('link', { name: 'Crear plan' })).toHaveAttribute(
        'href',
        '/despensa/nuevo/',
      );
      expect(screen.getByRole('link', { name: 'Ver planes anteriores' })).toHaveAttribute(
        'href',
        '/despensa/',
      );
    });

    it('Despensa without plans invites to create one', async () => {
      await addRecipe(ws, 'Sopa');
      render(<PantryScreen />);

      expect(
        await screen.findByText('Aquí vivirán tus planes y sus listas de compras'),
      ).toBeInTheDocument();
      expect(screen.getByRole('link', { name: 'Crear plan' })).toHaveAttribute(
        'href',
        '/despensa/nuevo/',
      );
    });
  });

  it('Home lists current and future plans, the nearest first, and leaves past ones out', async () => {
    await day('Dentro de un mes', addDays(today, 30));
    await day('Ayer', addDays(today, -1));
    await day('Hoy', today);
    await ws.plans.accept(
      planInput({
        name: 'Semana en curso',
        planType: 'week',
        startDate: addDays(today, -2),
        endDate: addDays(today, 4),
        meals: [],
      }),
    );
    await day('Mañana', addDays(today, 1));
    render(<HomeScreen />);

    await waitFor(() =>
      expect(cardNames()).toEqual(['Semana en curso', 'Hoy', 'Mañana', 'Dentro de un mes']),
    );
    expect(screen.getByRole('list', { name: 'Planes vigentes y próximos' })).toBeInTheDocument();
  });

  it('Despensa lists every plan, past ones included, by start date, with "Nuevo plan"', async () => {
    await day('Ayer', addDays(today, -1));
    await day('Dentro de un mes', addDays(today, 30));
    await day('Hoy', today);
    render(<PantryScreen />);

    await waitFor(() => expect(cardNames()).toEqual(['Dentro de un mes', 'Hoy', 'Ayer']));
    expect(screen.getByRole('link', { name: 'Nuevo plan' })).toHaveAttribute(
      'href',
      '/despensa/nuevo/',
    );
    expect(screen.getByText('3 planes')).toBeInTheDocument();
  });

  it('a card shows name, dates, type and whether it is running or unsent', async () => {
    const start = addDays(today, -1);
    const end = addDays(today, 5);
    const sopa = await addRecipe(ws, 'Sopa');
    const week = await ws.plans.accept(
      planInput({
        name: 'Semana de sopas',
        planType: 'week',
        startDate: start,
        endDate: end,
        meals: [
          { date: start, mealType: 'cena', recipeUid: sopa.uid },
          { date: today, mealType: 'cena', recipeUid: sopa.uid },
          { date: end, mealType: 'cena', recipeUid: null },
        ],
      }),
    );
    await day('Un día', addDays(today, 10));
    render(<PantryScreen />);

    const link = await screen.findByRole('link', { name: 'Semana de sopas' });
    expect(link).toHaveAttribute('href', `/despensa/plan/?id=${week.uid}`);
    const card = link.closest('article') as HTMLElement;
    expect(within(card).getByText('Semana')).toBeInTheDocument();
    expect(within(card).getByText('En curso')).toBeInTheDocument();
    expect(within(card).getByText(formatPlanDate(start))).toHaveAttribute('datetime', start);
    expect(within(card).getByText(formatPlanDate(end))).toHaveAttribute('datetime', end);
    expect(within(card).getByText('7 días · 2 comidas')).toBeInTheDocument();
    expect(within(card).getByText('Pendiente de sincronizar')).toBeInTheDocument();

    // A one-day plan has no end date line.
    const single = screen.getByRole('link', { name: 'Un día' }).closest('article') as HTMLElement;
    expect(within(single).getByText('Día')).toBeInTheDocument();
    expect(within(single).getAllByText(/\d{4}$/)).toHaveLength(1);
    expect(within(single).queryByText('En curso')).not.toBeInTheDocument();
  });

  it('deleting asks first, naming the plan; cancelling keeps it', async () => {
    const user = userEvent.setup();
    await day('Cena del lunes', today);
    render(<HomeScreen />);

    await user.click(await screen.findByRole('button', { name: 'Eliminar plan «Cena del lunes»' }));
    const dialog = await screen.findByRole('alertdialog', {
      name: '¿Eliminar el plan «Cena del lunes»?',
    });
    expect(dialog).toHaveTextContent('También se eliminará su lista de compras.');
    await user.click(within(dialog).getByRole('button', { name: 'Cancelar' }));

    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    expect(cardNames()).toEqual(['Cena del lunes']);
    expect(await ws.plans.list()).toHaveLength(1);
  });

  it('confirming deletes the plan, says so and moves focus to the next card', async () => {
    const user = userEvent.setup();
    await day('Primero', today);
    await day('Segundo', addDays(today, 1));
    await ws.engine.runCycle();
    render(
      <>
        <HomeScreen />
        <ToastRegion />
      </>,
    );

    await user.click(await screen.findByRole('button', { name: 'Eliminar plan «Primero»' }));
    const dialog = await screen.findByRole('alertdialog');
    await user.click(within(dialog).getByRole('button', { name: 'Eliminar plan' }));

    await waitFor(() => expect(cardNames()).toEqual(['Segundo']));
    expect(await screen.findByText('Plan eliminado')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('link', { name: 'Segundo' })).toHaveFocus());
    // Deleted through the queue, like any other change.
    expect(await ws.outbox()).toMatchObject([{ entity: 'pantry-plan', type: 'delete' }]);
  });

  it('Despensa offers to continue a plan left unfinished', async () => {
    await day('Hoy', today);
    await ws.planDrafts.save({
      step: 'configure',
      meals: null,
      config: {
        name: 'Semana a medias',
        nameEdited: true,
        planType: 'day',
        startDate: today,
        endDate: today,
        mealTypes: ['cena'],
        filters: NO_FILTERS,
      },
    });
    render(<PantryScreen />);

    expect(await screen.findByText('Tienes un plan sin terminar')).toBeInTheDocument();
    expect(screen.getByText(/«Semana a medias»/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Continuar plan' })).toHaveAttribute(
      'href',
      '/despensa/nuevo/',
    );
  });
});
