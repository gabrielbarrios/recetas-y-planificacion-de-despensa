import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastRegion } from '@/components/ui';
import type { LocalRecipe } from '@/data';
import type * as HooksModule from '@/data/hooks/index';
import { draft, line, type TestWorkspace } from '@/test/harness';
import { createUiState, openUiWorkspace, workspaceOf } from '@/test/ui-workspace';
import { ConflictsScreen } from './conflicts-screen';

const state = vi.hoisted(() => ({ current: null as unknown }));
const ui = () => state.current as ReturnType<typeof createUiState>;

vi.mock('@/data/hooks/index', async (importOriginal) => ({
  ...(await importOriginal<typeof HooksModule>()),
  useWorkspace: () => workspaceOf(ui()),
  useNetwork: () => ui().network,
}));

vi.mock('next/link', () => ({
  default: ({ href, children, ...props }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

vi.mock('../shell/connected-sync-indicator', () => ({ ConnectedSyncIndicator: () => null }));

const NO_FILTERS = { durationMin: null, durationMax: null, difficulties: [], costs: [] };

describe('ConflictsScreen', () => {
  let ws: TestWorkspace;
  let user: ReturnType<typeof userEvent.setup>;

  const open = () =>
    render(
      <>
        <ConflictsScreen />
        <ToastRegion />
      </>,
    );
  const card = (name: string) => screen.findByRole('region', { name });
  const serverData = (uid: string) => ws.server.records.get(uid);
  const remoteEdit = (uid: string, entity: 'recipe' | 'pantry-plan', patch: object) =>
    ws.server.remoteUpsert(uid, { ...serverData(uid)?.data, ...patch }, entity);

  /** A recipe changed here and on another device. */
  const recipeEditedOnBoth = async () => {
    const recipe = await ws.recipes.save(
      draft({ name: 'Guacamole', ingredients: [line('Aguacate', '2', 'Pieza')] }),
    );
    await ws.engine.runCycle();
    remoteEdit(recipe.uid, 'recipe', { name: 'Guacamole del otro', servings: 8 });
    await ws.recipes.save(
      draft({
        name: 'Guacamole mío',
        servings: 2,
        ingredients: [line('Aguacate', '3', 'Pieza')],
      }),
      { uid: recipe.uid },
    );
    await ws.engine.runCycle();
    return recipe.uid;
  };

  beforeEach(async () => {
    state.current = createUiState();
    ws = await openUiWorkspace(ui());
    user = userEvent.setup();
  });

  afterEach(async () => {
    await ws.store.destroy();
  });

  it('says so when there is nothing to resolve', async () => {
    open();

    expect(
      await screen.findByRole('heading', { level: 2, name: 'No hay conflictos por resolver' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { level: 1, name: 'Conflictos de sincronización' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Volver a Cuenta' })).toHaveAttribute(
      'href',
      '/cuenta/',
    );
  });

  it('shows the two versions of a recipe side by side and marks what differs with text', async () => {
    await recipeEditedOnBoth();
    open();

    const region = await card('Receta «Guacamole mío»');
    expect(
      within(region).getByText(
        'Esta receta cambió en otro dispositivo. Elige qué versión conservar.',
      ),
    ).toBeInTheDocument();
    expect(
      within(region).getByText('Lo que no coincide: nombre, porciones, ingredientes.'),
    ).toBeInTheDocument();

    const mine = within(region).getByRole('region', { name: 'Tu versión, en este dispositivo' });
    const theirs = within(region).getByRole('region', { name: 'Versión del otro dispositivo' });
    expect(within(mine).getByText('Guacamole mío')).toBeInTheDocument();
    expect(within(mine).getByText('3 piezas Aguacate')).toBeInTheDocument();
    expect(within(theirs).getByText('Guacamole del otro')).toBeInTheDocument();
    expect(within(theirs).getByText('8')).toBeInTheDocument();
    expect(within(theirs).getByText('2 piezas Aguacate')).toBeInTheDocument();
    // Three lines differ in each version, and the badge says it in words.
    expect(within(mine).getAllByText('Distinto')).toHaveLength(3);
    expect(within(theirs).getAllByText('Distinto')).toHaveLength(3);

    const actions = within(region).getByRole('group', { name: 'Receta «Guacamole mío»' });
    expect(
      within(actions)
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual(['Conservar la mía', 'Conservar la del otro dispositivo', 'Conservar ambas']);
  });

  it('"Conservar la mía" queues my version on top of theirs and leaves the screen empty', async () => {
    const uid = await recipeEditedOnBoth();
    open();
    const region = await card('Receta «Guacamole mío»');

    await user.click(within(region).getByRole('button', { name: 'Conservar la mía' }));

    expect(
      await screen.findByText('Se conservó tu versión. Se enviará al sincronizar.'),
    ).toBeInTheDocument();
    expect(
      await screen.findByRole('heading', { name: 'No hay conflictos por resolver' }),
    ).toBeInTheDocument();
    expect(await ws.outbox()).toMatchObject([{ uid, baseVersion: 2, status: 'pending' }]);
    await waitFor(() => expect(screen.getByRole('heading', { level: 1 })).toHaveFocus());
  });

  it('"Conservar la del otro dispositivo" asks before throwing my version away', async () => {
    const uid = await recipeEditedOnBoth();
    open();
    const region = await card('Receta «Guacamole mío»');

    await user.click(
      within(region).getByRole('button', { name: 'Conservar la del otro dispositivo' }),
    );
    const dialog = await screen.findByRole('alertdialog', {
      name: '¿Descartar tu versión de «Guacamole mío»?',
    });
    expect(dialog).toHaveTextContent('Los cambios que hiciste en este dispositivo se perderán.');

    // Cancelling changes nothing.
    await user.click(within(dialog).getByRole('button', { name: 'Cancelar' }));
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
    expect(await ws.store.count('conflicts')).toBe(1);

    await user.click(
      within(region).getByRole('button', { name: 'Conservar la del otro dispositivo' }),
    );
    await user.click(
      within(
        await screen.findByRole('alertdialog', {
          name: '¿Descartar tu versión de «Guacamole mío»?',
        }),
      ).getByRole('button', { name: 'Descartar mi versión' }),
    );

    expect(
      await screen.findByText('Se conservó la versión del otro dispositivo'),
    ).toBeInTheDocument();
    expect(await ws.store.get<LocalRecipe>('recipes', uid)).toMatchObject({
      name: 'Guacamole del otro',
      syncState: 'synced',
    });
    expect(await ws.outbox()).toEqual([]);
  });

  it('"Conservar ambas" keeps theirs and makes mine a new recipe', async () => {
    await recipeEditedOnBoth();
    open();
    const region = await card('Receta «Guacamole mío»');
    expect(within(region).getByText(/guarda la tuya como una receta\s+nueva/)).toBeInTheDocument();

    await user.click(within(region).getByRole('button', { name: 'Conservar ambas' }));

    expect(
      await screen.findByText('Se conservaron las dos. La tuya quedó como una receta nueva.'),
    ).toBeInTheDocument();
    expect((await ws.recipes.list({ orderBy: 'name' })).map((recipe) => recipe.name)).toEqual([
      'Guacamole del otro',
      'Guacamole mío (copia)',
    ]);
  });

  it('a store edited here and deleted there: restore with my changes or accept the deletion', async () => {
    const kept = await ws.stores.add({ name: 'Mercado' });
    const gone = await ws.stores.add({ name: 'Tianguis' });
    await ws.engine.runCycle();
    ws.server.remoteDelete(kept.uid);
    ws.server.remoteDelete(gone.uid);
    await ws.stores.rename(kept.uid, { name: 'Mercado nuevo' });
    await ws.stores.rename(gone.uid, { name: 'Tianguis nuevo' });
    await ws.engine.runCycle();
    open();

    const first = await card('Tienda «Mercado nuevo»');
    expect(
      within(first).getByText(
        'Esta tienda se eliminó en otro dispositivo, y aquí tiene cambios sin enviar. Elige qué hacer.',
      ),
    ).toBeInTheDocument();
    expect(
      within(within(first).getByRole('region', { name: 'Versión del otro dispositivo' })).getByText(
        'Se eliminó en el otro dispositivo.',
      ),
    ).toBeInTheDocument();
    expect(
      within(first)
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual(['Restaurar con mis cambios', 'Aceptar la eliminación']);

    await user.click(within(first).getByRole('button', { name: 'Restaurar con mis cambios' }));
    expect(
      await screen.findByText('Se restauró con tus cambios. Se enviará al sincronizar.'),
    ).toBeInTheDocument();

    const second = await card('Tienda «Tianguis nuevo»');
    await user.click(within(second).getByRole('button', { name: 'Aceptar la eliminación' }));
    const dialog = await screen.findByRole('alertdialog', {
      name: '¿Aceptar la eliminación de «Tianguis nuevo»?',
    });
    await user.click(within(dialog).getByRole('button', { name: 'Aceptar la eliminación' }));

    expect(await screen.findByText('Eliminación aceptada')).toBeInTheDocument();
    expect((await ws.stores.list()).map((store) => store.name)).toEqual(['Mercado nuevo']);
    expect(await ws.store.count('conflicts')).toBe(0);
  });

  it('a plan deleted here and edited there: delete anyway or keep it', async () => {
    const sopa = await ws.recipes.save(draft({ name: 'Sopa' }));
    const plan = await ws.plans.accept({
      name: 'Cena del lunes',
      planType: 'day',
      startDate: '2026-12-07',
      endDate: '2026-12-07',
      mealTypes: ['cena'],
      filters: NO_FILTERS,
      meals: [{ date: '2026-12-07', mealType: 'cena', recipeUid: sopa.uid }],
    });
    await ws.engine.runCycle();
    remoteEdit(plan.uid, 'pantry-plan', { name: 'Cena cambiada' });
    await ws.plans.remove(plan.uid);
    await ws.engine.runCycle();
    open();

    const region = await card('Plan «Cena del lunes»');
    expect(
      within(region).getByText(
        'Este plan se modificó en otro dispositivo después de que lo eliminaste aquí. Elige qué hacer.',
      ),
    ).toBeInTheDocument();
    const mine = within(region).getByRole('region', { name: 'Tu versión, en este dispositivo' });
    expect(within(mine).getByText('La eliminaste en este dispositivo. Así estaba:')).toBeVisible();
    expect(within(mine).getByText('lun 7 dic, Cena: Sopa')).toBeInTheDocument();
    expect(
      within(region)
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual(['Eliminar de todos modos', 'Conservar']);

    // Deleting what the other device changed asks first.
    await user.click(within(region).getByRole('button', { name: 'Eliminar de todos modos' }));
    const dialog = await screen.findByRole('alertdialog', {
      name: '¿Eliminar «Cena del lunes» de todos modos?',
    });
    await user.click(within(dialog).getByRole('button', { name: 'Cancelar' }));
    await waitFor(() => expect(dialog).not.toBeInTheDocument());

    await user.click(within(region).getByRole('button', { name: 'Conservar' }));
    expect(
      await screen.findByText('Se conservó la versión del otro dispositivo'),
    ).toBeInTheDocument();
    expect(await ws.plans.list()).toMatchObject([{ name: 'Cena cambiada', syncState: 'synced' }]);
  });

  it('a plan edited on two devices offers two choices, never "Conservar ambas"', async () => {
    const plan = await ws.plans.accept({
      name: 'Cena del lunes',
      planType: 'day',
      startDate: '2026-12-07',
      endDate: '2026-12-07',
      mealTypes: ['cena'],
      filters: NO_FILTERS,
      meals: [{ date: '2026-12-07', mealType: 'cena', recipeUid: null }],
    });
    const sopa = await ws.recipes.save(draft({ name: 'Sopa' }));
    await ws.engine.runCycle();
    remoteEdit(plan.uid, 'pantry-plan', { name: 'Cena cambiada' });
    await ws.plans.setMeal(plan.uid, { date: '2026-12-07', mealType: 'cena' }, sopa.uid);
    await ws.engine.runCycle();
    open();

    const region = await card('Plan «Cena del lunes»');
    expect(within(region).getByText('Lo que no coincide: nombre, comidas.')).toBeInTheDocument();
    expect(
      within(region)
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual(['Conservar la mía', 'Conservar la del otro dispositivo']);
    expect(within(region).getByText('lun 7 dic, Cena: Sopa')).toBeInTheDocument();
    expect(within(region).getByText('lun 7 dic, Cena: sin receta')).toBeInTheDocument();
  });

  it('a conflict settled in another tab is not an error', async () => {
    await recipeEditedOnBoth();
    open();
    const region = await card('Receta «Guacamole mío»');
    const [conflict] = await workspaceOf(ui()).conflicts.list();
    const resolve = vi.spyOn(workspaceOf(ui()).conflicts, 'resolve');
    resolve.mockImplementationOnce(async (opId, choice) => {
      resolve.mockRestore();
      await workspaceOf(ui()).conflicts.resolve(opId, choice);
      await workspaceOf(ui()).conflicts.resolve(conflict?.opId ?? '', choice);
    });

    await user.click(within(region).getByRole('button', { name: 'Conservar la mía' }));

    expect(await screen.findByText('Este conflicto ya estaba resuelto')).toBeInTheDocument();
    expect(
      await screen.findByRole('heading', { name: 'No hay conflictos por resolver' }),
    ).toBeInTheDocument();
  });
});
