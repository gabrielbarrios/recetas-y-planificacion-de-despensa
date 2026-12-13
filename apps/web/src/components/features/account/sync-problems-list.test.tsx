import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastRegion } from '@/components/ui';
import type * as HooksModule from '@/data/hooks/index';
import { errorResponse } from '@/test/fake-server';
import { draft, type TestWorkspace } from '@/test/harness';
import { createUiState, openUiWorkspace, workspaceOf } from '@/test/ui-workspace';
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

describe('SyncProblemsList', () => {
  let ws: TestWorkspace;
  let user: ReturnType<typeof userEvent.setup>;

  const sync = () =>
    workspaceOf(ui()).sync as unknown as Record<'retry' | 'discard', ReturnType<typeof vi.fn>>;
  const open = () =>
    render(
      <>
        <SyncProblemsList />
        <ToastRegion />
      </>,
    );
  const list = () => screen.findByRole('list', { name: 'Cambios que no se pudieron enviar' });

  /** A recipe the server refuses with a validation error. */
  const refusedRecipe = async () => {
    ws.server.intercept((call, proceed) =>
      call.method === 'PUT' && call.path.startsWith('/recipes/')
        ? errorResponse(422, 'VALIDATION_ERROR', 'El nombre no es válido.')
        : proceed(),
    );
    const recipe = await ws.recipes.save(draft({ name: 'Guacamole' }));
    await ws.engine.runCycle();
    ws.server.intercept(null);
    return recipe;
  };

  beforeEach(async () => {
    state.current = createUiState();
    ws = await openUiWorkspace(ui());
    user = userEvent.setup();
  });

  afterEach(async () => {
    await ws.store.destroy();
  });

  it('renders nothing while every change can be sent', async () => {
    await ws.stores.add({ name: 'Mercado' });
    const { container } = open();
    await waitFor(() => expect(container).toBeEmptyDOMElement());
  });

  it('a refused change says why and can be retried, fixed or discarded', async () => {
    const recipe = await refusedRecipe();
    sync().retry.mockResolvedValue({ outcome: 'completed' });
    open();

    const item = within(await list()).getByRole('listitem');
    expect(item).toHaveTextContent('Receta «Guacamole»: no se pudo guardar');
    expect(item).toHaveTextContent('El nombre no es válido.');
    expect(within(item).getByRole('link', { name: 'Corregir receta' })).toHaveAttribute(
      'href',
      `/recetas/editar/?id=${recipe.uid}`,
    );
    const retry = within(item).getByRole('button', { name: 'Reintentar' });
    expect(retry).toHaveAccessibleDescription('Receta «Guacamole»: no se pudo guardar');
    expect(within(item).getByRole('button', { name: 'Descartar cambio' })).toBeInTheDocument();

    await user.click(retry);

    const [queued] = (await ws.outbox()).filter((op) => op.entity === 'recipe');
    expect(sync().retry).toHaveBeenCalledWith(queued?.opId);
  });

  it('tells when a retry could not be sent either', async () => {
    await refusedRecipe();
    sync().retry.mockResolvedValue({ outcome: 'retry', reason: 'network' });
    open();

    await user.click(within(await list()).getByRole('button', { name: 'Reintentar' }));

    expect(
      await screen.findByText(
        'No se pudo enviar ahora. Se intentará de nuevo cuando haya conexión.',
      ),
    ).toBeInTheDocument();
  });

  it('the other changes are sent while a refused one waits for the user', async () => {
    await refusedRecipe();
    const store = await ws.stores.add({ name: 'Mercado' });

    const result = await ws.engine.runCycle();

    expect(result).toMatchObject({ outcome: 'completed', pushed: 1 });
    expect(ws.server.records.get(store.uid)?.version).toBe(1);
    expect((await ws.outbox()).map((op) => [op.entity, op.status])).toEqual([['recipe', 'failed']]);
  });

  it('a conflict leads to the screen that shows both versions, not to a discard', async () => {
    const store = await ws.stores.add({ name: 'Mercado' });
    await ws.engine.runCycle();
    ws.server.remoteUpsert(store.uid, { name: 'Mercado del otro', description: null });
    await ws.stores.rename(store.uid, { name: 'Mercado mío' });
    await ws.engine.runCycle();
    open();

    const item = within(await list()).getByRole('listitem');
    expect(item).toHaveTextContent('Tienda «Mercado mío»: cambió en otro dispositivo');
    expect(within(item).getByRole('link', { name: 'Resolver conflicto' })).toHaveAttribute(
      'href',
      '/cuenta/conflictos/',
    );
    expect(within(item).queryByRole('button', { name: 'Reintentar' })).not.toBeInTheDocument();
    expect(
      within(item).queryByRole('button', { name: 'Descartar cambio' }),
    ).not.toBeInTheDocument();
  });
});
