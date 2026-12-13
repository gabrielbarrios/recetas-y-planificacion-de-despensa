import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastRegion } from '@/components/ui';
import type * as HooksModule from '@/data/hooks/index';
import { draft, line, type TestWorkspace } from '@/test/harness';
import { createUiState, openUiWorkspace, workspaceOf } from '@/test/ui-workspace';
import { StoresSection } from './stores-section';
import { SyncProblemsList } from './sync-problems-list';

const state = vi.hoisted(() => ({ current: null as unknown }));
const ui = () => state.current as ReturnType<typeof createUiState>;

vi.mock('@/data/hooks/index', async (importOriginal) => ({
  ...(await importOriginal<typeof HooksModule>()),
  useWorkspace: () => workspaceOf(ui()),
}));

vi.mock('next/link', () => ({
  default: ({ href, children, ...props }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

describe('StoresSection', () => {
  let ws: TestWorkspace;

  const names = () =>
    within(screen.getByRole('list', { name: 'Tiendas' }))
      .getAllByRole('listitem')
      .map((item) => item.textContent);

  beforeEach(async () => {
    state.current = createUiState();
    ws = await openUiWorkspace(ui());
  });

  afterEach(async () => {
    await ws.store.destroy();
  });

  const renderSection = () =>
    render(
      <>
        <StoresSection />
        <ToastRegion />
      </>,
    );

  it('lists the stores by name and says when there are none', async () => {
    renderSection();
    expect(await screen.findByText(/Aún no tienes tiendas/)).toBeInTheDocument();

    await ws.stores.add({ name: 'Súper' });
    await ws.stores.add({ name: 'aurrera' });
    await ws.stores.add({ name: 'Mercado' });

    await waitFor(() => expect(names()).toEqual(['aurrera', 'Mercado', 'Súper']));
  });

  it('adds a store and queues it', async () => {
    const user = userEvent.setup();
    renderSection();

    await user.type(await screen.findByLabelText('Nueva tienda'), 'Tianguis del sábado{Enter}');

    await waitFor(() => expect(names()).toEqual(['Tianguis del sábado']));
    expect(screen.getByLabelText('Nueva tienda')).toHaveValue('');
    expect(await ws.outbox()).toMatchObject([
      { entity: 'store', type: 'upsert', payload: { name: 'Tianguis del sábado' } },
    ]);
  });

  it('refuses a duplicate name on the field, ignoring case and accents', async () => {
    const user = userEvent.setup();
    await ws.stores.add({ name: 'Súper Mercado' });
    renderSection();

    const input = await screen.findByLabelText('Nueva tienda');
    await user.type(input, 'super  mercado');
    await user.click(screen.getByRole('button', { name: 'Agregar tienda' }));

    expect(await screen.findByText('Ya tienes una tienda con ese nombre.')).toBeInTheDocument();
    expect(input).toBeInvalid();
    expect(input).toHaveValue('super  mercado');
    expect(await ws.stores.listByName()).toHaveLength(1);
  });

  it('refuses an empty name with the shared message', async () => {
    const user = userEvent.setup();
    renderSection();

    await user.click(await screen.findByRole('button', { name: 'Agregar tienda' }));

    expect(await screen.findByText('Escribe el nombre de la tienda.')).toBeInTheDocument();
  });

  it('renames a store, with the duplicate error inside the dialog', async () => {
    const user = userEvent.setup();
    await ws.stores.add({ name: 'Mercado' });
    await ws.stores.add({ name: 'Súper' });
    renderSection();

    await user.click(await screen.findByRole('button', { name: 'Cambiar el nombre de Mercado' }));
    const dialog = await screen.findByRole('dialog', { name: 'Cambiar nombre de la tienda' });
    const input = within(dialog).getByLabelText('Nombre');
    expect(input).toHaveValue('Mercado');
    await user.clear(input);
    await user.type(input, 'super');
    await user.click(within(dialog).getByRole('button', { name: 'Guardar nombre' }));
    expect(
      await within(dialog).findByText('Ya tienes una tienda con ese nombre.'),
    ).toBeInTheDocument();

    await user.clear(input);
    await user.type(input, 'Mercado de Jamaica');
    await user.click(within(dialog).getByRole('button', { name: 'Guardar nombre' }));

    await waitFor(() => expect(names()).toEqual(['Mercado de Jamaica', 'Súper']));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('deletes after explaining what happens to the recipes that use it', async () => {
    const user = userEvent.setup();
    await ws.recipes.save(draft({ ingredients: [line('Aguacate', '2', 'Pieza', 'Mercado')] }));
    renderSection();

    await user.click(await screen.findByRole('button', { name: 'Eliminar Mercado' }));
    const dialog = await screen.findByRole('alertdialog', {
      name: '¿Eliminar la tienda «Mercado»?',
    });
    expect(dialog).toHaveTextContent('1 receta la usa.');
    expect(dialog).toHaveTextContent(
      'Las recetas no se modifican; sus ingredientes quedarán sin lugar de compra asignado en listas nuevas.',
    );
    await user.click(within(dialog).getByRole('button', { name: 'Eliminar tienda' }));

    await waitFor(async () => expect(await ws.stores.listByName()).toEqual([]));
    expect(await screen.findByText(/Aún no tienes tiendas/)).toBeInTheDocument();
  });
});

describe('SyncProblemsList', () => {
  let ws: TestWorkspace;

  beforeEach(async () => {
    state.current = createUiState();
    ws = await openUiWorkspace(ui());
  });

  afterEach(async () => {
    await ws.store.destroy();
  });

  it('lists each refused change with its reason, a way to fix it and a way to drop it', async () => {
    const user = userEvent.setup();
    const saved = await ws.recipes.save(draft({ name: 'Guacamole' }));
    const [op] = await ws.outbox();
    await ws.store.put('outbox', {
      ...op,
      status: 'failed',
      attempts: 1,
      lastError: 'La receta usa algo que ya no existe.',
      lastErrorCode: 'REFERENCE_NOT_FOUND',
    });
    const workspace = workspaceOf(ui());
    render(
      <>
        <SyncProblemsList />
        <ToastRegion />
      </>,
    );

    const list = await screen.findByRole('list', { name: 'Cambios que no se pudieron enviar' });
    expect(within(list).getByText('Receta «Guacamole»: no se pudo guardar')).toBeInTheDocument();
    expect(within(list).getByText('La receta usa algo que ya no existe.')).toBeInTheDocument();
    expect(within(list).getByRole('link', { name: 'Corregir receta' })).toHaveAttribute(
      'href',
      `/recetas/editar/?id=${saved.uid}`,
    );

    await user.click(within(list).getByRole('button', { name: 'Descartar cambio' }));
    const dialog = await screen.findByRole('alertdialog', { name: '¿Descartar este cambio?' });
    await user.click(within(dialog).getByRole('button', { name: 'Descartar cambio' }));

    await waitFor(() => expect(workspace.sync.discard).toHaveBeenCalledWith(op?.opId));
  });

  it('renders nothing when no change is stuck', async () => {
    await ws.recipes.save(draft());
    const { container } = render(<SyncProblemsList />);

    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(container).toBeEmptyDOMElement();
  });
});
