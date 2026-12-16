import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastRegion } from '@/components/ui';
import type { LocalPlan } from '@/data';
import type * as HooksModule from '@/data/hooks/index';
import { draft, line, type TestWorkspace } from '@/test/harness';
import { listItems, readItems } from '@/test/shopping';
import { createUiState, openUiWorkspace, workspaceOf } from '@/test/ui-workspace';
import { SyncProblemsList } from '../account/sync-problems-list';
import { PlanDetailScreen } from './plan-detail-screen';
import { addRecipe, planInput } from './plan-test-support';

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

const MONDAY_DINNER = 'Cena del lunes 7 de diciembre';
const MONDAY_LUNCH = 'Comida del lunes 7 de diciembre';

describe('PlanDetailScreen', () => {
  let ws: TestWorkspace;
  let user: ReturnType<typeof userEvent.setup>;

  const open = (uid: string) => {
    ui().search = new URLSearchParams({ id: uid });
    return render(
      <>
        <PlanDetailScreen />
        <ToastRegion />
      </>,
    );
  };
  const stored = (uid: string) => ws.store.get<LocalPlan>('plans', uid);
  const slot = (name: string) => screen.getByRole('group', { name });
  /** A synced one-day plan with lunch and dinner. */
  const twoMeals = async (lunchUid: string | null, dinnerUid: string | null) => {
    const plan = await ws.plans.accept(
      planInput({
        name: 'Lunes en casa',
        mealTypes: ['comida', 'cena'],
        filters: { durationMin: 10, durationMax: 90, difficulties: ['easy'], costs: [] },
        meals: [
          { date: '2026-12-07', mealType: 'comida', recipeUid: lunchUid },
          { date: '2026-12-07', mealType: 'cena', recipeUid: dinnerUid },
        ],
      }),
    );
    await ws.engine.runCycle();
    return plan;
  };

  beforeEach(async () => {
    state.current = createUiState();
    ws = await openUiWorkspace(ui());
    user = userEvent.setup();
  });

  afterEach(async () => {
    await ws.store.destroy();
  });

  it('a plan that is not on the device says so', async () => {
    open('00000000-0000-4000-8000-000000000000');

    expect(await screen.findByText('Este plan ya no está disponible')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Ver mis planes' })).toHaveAttribute(
      'href',
      '/despensa/',
    );
  });

  it('shows the dates, the configuration used and each recipe linked to its page', async () => {
    const tacos = await addRecipe(ws, 'Tacos', ['comida']);
    const sopa = await addRecipe(ws, 'Sopa');
    const plan = await twoMeals(tacos.uid, sopa.uid);
    open(plan.uid);

    expect(await screen.findByRole('heading', { level: 1, name: 'Lunes en casa' })).toBeVisible();
    expect(screen.getByText('Del 7 de diciembre de 2026 · 1 día')).toBeInTheDocument();
    expect(screen.getByText('Comida y Cena')).toBeInTheDocument();
    expect(screen.getByText('Duración: de 10 min a 1 h 30 min')).toBeInTheDocument();
    expect(screen.getByText('Dificultad: fácil')).toBeInTheDocument();
    expect(within(slot(MONDAY_LUNCH)).getByRole('link', { name: 'Tacos' })).toHaveAttribute(
      'href',
      `/recetas/ver/?id=${tacos.uid}`,
    );
    expect(within(slot(MONDAY_DINNER)).getByRole('link', { name: 'Sopa' })).toHaveAttribute(
      'href',
      `/recetas/ver/?id=${sopa.uid}`,
    );
    // The plan is the first of two tabs; the list is not drawn until asked for.
    const tabs = screen.getByRole('tablist', { name: 'Secciones del plan' });
    expect(within(tabs).getByRole('tab', { name: 'Plan' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(within(tabs).getByRole('tab', { name: 'Compras' })).toHaveAttribute(
      'aria-selected',
      'false',
    );
    expect(screen.queryByRole('heading', { name: 'Lista de compras' })).not.toBeInTheDocument();
  });

  it('a recipe renamed after the plan shows its current name', async () => {
    const sopa = await addRecipe(ws, 'Sopa');
    const plan = await twoMeals(null, sopa.uid);
    await ws.recipes.save(draft({ name: 'Sopa de fideo' }), { uid: sopa.uid });
    open(plan.uid);

    expect(
      await within(await screen.findByRole('group', { name: MONDAY_DINNER })).findByRole('link', {
        name: 'Sopa de fideo',
      }),
    ).toBeInTheDocument();
  });

  it('a recipe that no longer exists shows the name the plan kept, as plain text', async () => {
    const tacos = await addRecipe(ws, 'Tacos', ['comida']);
    const sopa = await addRecipe(ws, 'Sopa');
    const plan = await twoMeals(tacos.uid, sopa.uid);
    await ws.recipes.remove(sopa.uid);
    open(plan.uid);

    const dinner = await screen.findByRole('group', { name: MONDAY_DINNER });
    expect(within(dinner).getByText('Sopa')).toBeInTheDocument();
    expect(within(dinner).getByText('Ya no está disponible')).toBeInTheDocument();
    expect(within(dinner).queryByRole('link')).not.toBeInTheDocument();
    expect(
      screen.getByText('Una receta de este plan ya no está disponible. Se conserva su nombre.'),
    ).toBeInTheDocument();
  });

  it('"Generar otra" on a slot saves a new version of the plan and leaves the rest alone', async () => {
    const tacos = await addRecipe(ws, 'Tacos', ['comida']);
    const sopa = await addRecipe(ws, 'Sopa');
    const pozole = await addRecipe(ws, 'Pozole');
    const plan = await twoMeals(tacos.uid, sopa.uid);
    open(plan.uid);

    await user.click(
      await screen.findByRole('button', { name: `Generar otra receta para ${MONDAY_DINNER}` }),
    );

    expect(await within(slot(MONDAY_DINNER)).findByRole('link', { name: 'Pozole' })).toBeVisible();
    expect(screen.getByText(`${MONDAY_DINNER}: ahora es Pozole`)).toBeInTheDocument();
    expect(await stored(plan.uid)).toMatchObject({
      syncState: 'pending',
      meals: [
        { mealType: 'comida', recipeUid: tacos.uid, recipeName: 'Tacos' },
        { mealType: 'cena', recipeUid: pozole.uid, recipeName: 'Pozole' },
      ],
    });
    // The change of recipe regenerates the list right behind the plan.
    expect(await ws.outbox()).toMatchObject([
      { entity: 'pantry-plan', uid: plan.uid, type: 'upsert', baseVersion: 1 },
      { entity: 'shopping-list', type: 'upsert', baseVersion: 1 },
    ]);
    // Lunch has no other recipe of its type that passes the filters.
    expect(
      screen.getByRole('button', { name: `Generar otra receta para ${MONDAY_LUNCH}` }),
    ).toBeDisabled();
  });

  it('"Buscar una receta" on a slot puts the chosen one there and the server accepts it', async () => {
    const sopa = await addRecipe(ws, 'Sopa');
    const mole = await addRecipe(ws, 'Mole negro', ['comida']);
    const plan = await twoMeals(null, sopa.uid);
    open(plan.uid);

    await user.click(
      await screen.findByRole('button', { name: `Buscar receta para ${MONDAY_LUNCH}` }),
    );
    const dialog = await screen.findByRole('dialog', { name: 'Elegir receta' });
    await user.click(within(dialog).getByRole('button', { name: 'Mole negro' }));

    expect(
      await within(slot(MONDAY_LUNCH)).findByRole('link', { name: 'Mole negro' }),
    ).toBeVisible();
    await ws.engine.runCycle();
    expect(await stored(plan.uid)).toMatchObject({
      version: 2,
      syncState: 'synced',
      meals: [
        { mealType: 'comida', recipeUid: mole.uid, recipeName: 'Mole negro' },
        { mealType: 'cena', recipeUid: sopa.uid },
      ],
    });
  });

  it('adding and removing meals saves the plan and regenerates its list, keeping the review', async () => {
    const tacos = await ws.recipes.save(
      draft({
        name: 'Tacos',
        mealTypes: ['comida'],
        ingredients: [line('Tortilla', '10', 'Pieza')],
      }),
    );
    const sopa = await ws.recipes.save(
      draft({ name: 'Sopa', mealTypes: ['cena'], ingredients: [line('Fideo', '1', 'Paquete')] }),
    );
    const flan = await ws.recipes.save(
      draft({ name: 'Flan', mealTypes: ['postre'], ingredients: [line('Leche', '1', 'Litro')] }),
    );
    const plan = await twoMeals(tacos.uid, sopa.uid);
    // Already reviewed: an extra and "Ya lo tengo".
    await ws.shoppingLists.addManual(plan.uid, {
      ingredient: { name: 'Pimienta' },
      quantity: { num: 50, den: 1 },
      unit: { name: 'Gramo' },
      store: null,
    });
    const tortillas = (await listItems(ws, plan.uid)).find(
      (item) => item.ingredientName === 'Tortilla de maíz',
    );
    await ws.shoppingLists.setExcluded(plan.uid, tortillas?.uid ?? '', true);
    open(plan.uid);

    await user.click(
      await screen.findByRole('button', { name: 'Agregar comida al lunes 7 de diciembre' }),
    );
    const dialog = await screen.findByRole('dialog', {
      name: 'Agregar comida al lunes 7 de diciembre',
    });
    await user.click(within(dialog).getByRole('button', { name: 'Postre' }));

    const dessert = await screen.findByRole('group', { name: 'Postre del lunes 7 de diciembre' });
    expect(within(dessert).getByRole('link', { name: 'Flan' })).toBeInTheDocument();
    await waitFor(async () =>
      expect(await stored(plan.uid)).toMatchObject({
        mealTypes: ['comida', 'cena', 'postre'],
        meals: [{ recipeUid: tacos.uid }, { recipeUid: sopa.uid }, { recipeUid: flan.uid }],
      }),
    );
    expect(screen.getByText('Comida, Cena y Postre')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Quitar cena del lunes 7 de diciembre' }));

    await waitFor(() =>
      expect(screen.queryByRole('group', { name: MONDAY_DINNER })).not.toBeInTheDocument(),
    );
    const after = await stored(plan.uid);
    expect(after?.mealTypes).toEqual(['comida', 'postre']);
    // The list follows the plan; the extra and "Ya lo tengo" are still there.
    expect(readItems(await listItems(ws, plan.uid))).toEqual([
      '1 l de leche',
      '50 g de pimienta negra',
      '10 piezas de tortilla de maíz',
    ]);
    expect(
      (await listItems(ws, plan.uid)).find((item) => item.ingredientName === 'Tortilla de maíz'),
    ).toMatchObject({ excluded: true });
    await ws.engine.runCycle();
    expect(await stored(plan.uid)).toMatchObject({ syncState: 'synced' });
  });

  it('a day of an accepted plan can get a second complemento; both count in the list and sync', async () => {
    const sopa = await ws.recipes.save(draft({ name: 'Sopa', mealTypes: ['cena'] }));
    const salsa = await ws.recipes.save(
      draft({
        name: 'Salsa',
        mealTypes: ['complemento'],
        ingredients: [line('Leche', '1', 'Litro')],
      }),
    );
    const arroz = await ws.recipes.save(
      draft({
        name: 'Arroz',
        mealTypes: ['complemento'],
        ingredients: [line('Leche', '1', 'Litro')],
      }),
    );
    const plan = await ws.plans.accept(
      planInput({
        mealTypes: ['cena', 'complemento'],
        meals: [
          { date: '2026-12-07', mealType: 'cena', recipeUid: sopa.uid },
          { date: '2026-12-07', mealType: 'complemento', recipeUid: salsa.uid },
        ],
      }),
    );
    await ws.engine.runCycle();
    open(plan.uid);
    const day = 'lunes 7 de diciembre';
    await screen.findByRole('group', { name: `Complemento del ${day}` });

    await user.click(screen.getByRole('button', { name: `Agregar comida al ${day}` }));
    const dialog = await screen.findByRole('dialog', { name: `Agregar comida al ${day}` });
    await user.click(within(dialog).getByRole('button', { name: 'Complemento' }));

    const second = await screen.findByRole('group', { name: `Complemento 2 del ${day}` });
    expect(within(second).getByRole('link', { name: 'Arroz' })).toBeInTheDocument();
    expect(
      within(slot(`Complemento 1 del ${day}`)).getByRole('link', { name: 'Salsa' }),
    ).toBeInTheDocument();
    await waitFor(async () =>
      expect((await stored(plan.uid))?.meals).toMatchObject([
        { mealType: 'cena', seq: 0 },
        { mealType: 'complemento', seq: 0, recipeUid: salsa.uid },
        { mealType: 'complemento', seq: 1, recipeUid: arroz.uid },
      ]),
    );
    // Two complementos of one day are two sources of the list.
    expect(readItems(await listItems(ws, plan.uid))).toContain('2 l de leche');
    await ws.engine.runCycle();
    expect(await stored(plan.uid)).toMatchObject({ syncState: 'synced' });

    // "Quitar" on the first one leaves the second with its seq.
    await user.click(
      within(slot(`Complemento 1 del ${day}`)).getByRole('button', {
        name: `Quitar complemento 1 del ${day}`,
      }),
    );
    const left = await screen.findByRole('group', { name: `Complemento del ${day}` });
    expect(within(left).getByRole('link', { name: 'Arroz' })).toBeInTheDocument();
    await waitFor(async () =>
      expect((await stored(plan.uid))?.meals).toMatchObject([
        { mealType: 'cena' },
        { mealType: 'complemento', seq: 1, recipeUid: arroz.uid },
      ]),
    );
    expect(readItems(await listItems(ws, plan.uid))).toContain('1 l de leche');
    await ws.engine.runCycle();
    expect(await stored(plan.uid)).toMatchObject({ syncState: 'synced' });
  });

  it('deleting asks first, naming the plan, and then goes back to Despensa', async () => {
    const plan = await twoMeals(null, null);
    open(plan.uid);

    await user.click(await screen.findByRole('button', { name: 'Eliminar plan' }));
    const dialog = await screen.findByRole('alertdialog', {
      name: '¿Eliminar el plan «Lunes en casa»?',
    });
    expect(dialog).toHaveTextContent(
      'También se eliminará su lista de compras. Tus recetas no se tocan.',
    );
    expect(await ws.plans.list()).toHaveLength(1);
    await user.click(within(dialog).getByRole('button', { name: 'Eliminar plan' }));

    await waitFor(() => expect(ui().router.replace).toHaveBeenCalledWith('/despensa/'));
    expect(await ws.plans.list()).toEqual([]);
    expect(await ws.outbox()).toMatchObject([{ entity: 'pantry-plan', type: 'delete' }]);
    expect(await screen.findByText('Plan eliminado')).toBeInTheDocument();
    // It stays on screen until the list takes over, instead of flashing "not found".
    expect(screen.queryByText('Este plan ya no está disponible')).not.toBeInTheDocument();
  });

  describe('a plan the server refused', () => {
    /** A plan whose only recipe was deleted on another device before it was sent. */
    const refused = async () => {
      const mole = await ws.recipes.save(draft({ name: 'Mole de olla', mealTypes: ['cena'] }));
      await ws.engine.runCycle();
      const plan = await ws.plans.accept(
        planInput({
          name: 'Cena con mole',
          meals: [{ date: '2026-12-07', mealType: 'cena', recipeUid: mole.uid }],
        }),
      );
      ws.server.remoteDelete(mole.uid);
      await ws.engine.runCycle();
      return plan;
    };

    it('says it could not be sent and why, and clearing the slot sends it', async () => {
      const plan = await refused();
      open(plan.uid);

      expect(await screen.findByText('No pudimos enviar este plan')).toBeInTheDocument();
      expect(screen.getByText(/Usa recetas que ya no están disponibles\./)).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: `Buscar receta para ${MONDAY_DINNER}` }));
      await user.click(await screen.findByRole('button', { name: 'Dejar vacío' }));
      await within(slot(MONDAY_DINNER)).findByText('Sin receta');
      const result = await ws.engine.runCycle();

      expect(result).toMatchObject({ failed: 0 });
      await waitFor(() =>
        expect(screen.queryByText('No pudimos enviar este plan')).not.toBeInTheDocument(),
      );
      expect(await stored(plan.uid)).toMatchObject({ version: 1, syncState: 'synced' });
    });

    it('is listed among the sync problems of Cuenta, with a way to the plan', async () => {
      const plan = await refused();
      render(<SyncProblemsList />);

      expect(
        await screen.findByText('Plan «Cena con mole»: no se pudo guardar'),
      ).toBeInTheDocument();
      expect(screen.getByText('Esta receta ya no está disponible.')).toBeInTheDocument();
      expect(screen.getByRole('link', { name: 'Revisar plan' })).toHaveAttribute(
        'href',
        `/despensa/plan/?id=${plan.uid}`,
      );
    });
  });

  it('a plan changed on another device says so instead of overwriting either version', async () => {
    const sopa = await addRecipe(ws, 'Sopa');
    const plan = await twoMeals(null, null);
    ws.server.remoteUpsert(
      plan.uid,
      { ...ws.server.records.get(plan.uid)?.data, name: 'Otro nombre' },
      'pantry-plan',
    );
    await ws.plans.setMeal(plan.uid, { date: '2026-12-07', mealType: 'cena' }, sopa.uid);
    await ws.engine.runCycle();
    open(plan.uid);

    expect(await screen.findByText('Este plan cambió en otro dispositivo')).toBeInTheDocument();
    // Both versions are compared on their own screen, with every choice.
    expect(screen.getByRole('link', { name: 'Revisar conflicto' })).toHaveAttribute(
      'href',
      '/cuenta/conflictos/',
    );
    expect(screen.queryByRole('button', { name: 'Descartar mis cambios' })).not.toBeInTheDocument();
    expect(within(slot(MONDAY_DINNER)).getByRole('link', { name: 'Sopa' })).toBeInTheDocument();
  });
});
