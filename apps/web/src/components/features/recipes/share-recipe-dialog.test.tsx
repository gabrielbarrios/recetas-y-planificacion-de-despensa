import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastRegion } from '@/components/ui';
import type * as HooksModule from '@/data/hooks/index';
import { draft, type TestWorkspace } from '@/test/harness';
import { createUiState, openUiWorkspace, workspaceOf } from '@/test/ui-workspace';
import { whatsAppUrl } from '../sharing/share-link-actions';
import { RecipeDetailScreen } from './recipe-detail-screen';
import { SHARE_RECIPE_DIALOG_TITLE, shareRecipeMessage } from './share-recipe-dialog';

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

describe('texts of the recipe share dialog', () => {
  it('the WhatsApp message names the recipe and carries the link', () => {
    expect(shareRecipeMessage('Mole', 'https://x.test/receta-compartida/?t=a')).toBe(
      'Te comparto la receta «Mole» de Despensa: https://x.test/receta-compartida/?t=a',
    );
  });
});

describe('"Compartir receta" in the detail of an own recipe', { timeout: 20_000 }, () => {
  let ws: TestWorkspace;
  let user: ReturnType<typeof userEvent.setup>;

  const syncedRecipe = async (visibility: 'private' | 'public' = 'private') => {
    const recipe = await ws.recipes.save(draft({ name: 'Guacamole', visibility }));
    await ws.engine.runCycle();
    const stored = await ws.recipes.get(recipe.uid);
    if (!stored) throw new Error('No recipe');
    return stored;
  };
  const open = async (uid: string) => {
    ui().search = new URLSearchParams({ id: uid });
    render(
      <>
        <RecipeDetailScreen />
        <ToastRegion />
      </>,
    );
    await screen.findByRole('heading', { level: 1, name: 'Guacamole' });
  };
  const openDialog = async () => {
    await user.click(screen.getByRole('button', { name: 'Compartir receta' }));
    return screen.findByRole('dialog', { name: SHARE_RECIPE_DIALOG_TITLE });
  };

  beforeEach(async () => {
    state.current = createUiState();
    ws = await openUiWorkspace(ui());
    user = userEvent.setup();
  });

  afterEach(async () => {
    await ws.store.destroy();
    Reflect.deleteProperty(navigator, 'share');
  });

  it('a private recipe: says only people with the link see it, creates the link and offers WhatsApp', async () => {
    const recipe = await syncedRecipe('private');
    await open(recipe.uid);
    const dialog = await openDialog();
    expect(dialog).toHaveTextContent(
      'Esta receta es privada: solo la verán las personas que tengan el enlace. No aparecerá en Buscar.',
    );

    await user.click(within(dialog).getByRole('button', { name: 'Crear enlace' }));

    const field = await within(dialog).findByRole('textbox', { name: 'Enlace de la receta' });
    const share = (await ws.recipes.get(recipe.uid))?.share;
    const url = `${window.location.origin}/receta-compartida/?t=${share?.token}`;
    expect(field).toHaveValue(url);
    const whatsapp = within(dialog).getByRole('link', {
      name: 'Compartir por WhatsApp, se abre en otra pestaña',
    });
    expect(whatsapp).toHaveAttribute('href', whatsAppUrl(shareRecipeMessage('Guacamole', url)));
    expect(whatsapp).toHaveAttribute('target', '_blank');
    expect(within(dialog).getByRole('status')).toHaveTextContent('Enlace creado');
    expect(within(dialog).queryByRole('button', { name: 'Compartir…' })).not.toBeInTheDocument();

    await user.keyboard('{Escape}');
    expect(await screen.findByText('Compartida por enlace')).toBeInTheDocument();
  });

  it('a public recipe: no note about privacy', async () => {
    const recipe = await syncedRecipe('public');
    await open(recipe.uid);
    const dialog = await openDialog();
    expect(dialog).not.toHaveTextContent('Esta receta es privada');
  });

  it('"Copiar enlace" copies it, and "Compartir…" uses the system share sheet', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    const shareSheet = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'share', { value: shareSheet, configurable: true });
    const recipe = await syncedRecipe();
    const share = await ws.recipeSharing.share(recipe);
    await open(recipe.uid);
    const dialog = await openDialog();
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });

    await user.click(within(dialog).getByRole('button', { name: 'Copiar enlace' }));
    const url = `${window.location.origin}/receta-compartida/?t=${share.token}`;
    expect(writeText).toHaveBeenCalledWith(url);
    expect(within(dialog).getByRole('status')).toHaveTextContent('Enlace copiado');

    await user.click(within(dialog).getByRole('button', { name: 'Compartir…' }));
    expect(shareSheet).toHaveBeenCalledWith({
      title: 'Receta: Guacamole',
      text: shareRecipeMessage('Guacamole', url),
      url,
    });
  });

  it('"Dejar de compartir" asks first and then revokes the link', async () => {
    const recipe = await syncedRecipe();
    await ws.recipeSharing.share(recipe);
    await open(recipe.uid);
    const dialog = await openDialog();

    await user.click(within(dialog).getByRole('button', { name: 'Dejar de compartir' }));
    const confirm = await screen.findByRole('alertdialog', {
      name: '¿Dejar de compartir «Guacamole»?',
    });
    expect(within(confirm).getByRole('button', { name: 'Cancelar' })).toHaveFocus();
    expect(confirm).toHaveTextContent('El enlace dejará de funcionar');
    await user.click(within(confirm).getByRole('button', { name: 'Dejar de compartir' }));

    expect(await within(dialog).findByRole('button', { name: 'Crear enlace' })).toBeInTheDocument();
    expect(ws.server.callsTo('DELETE', `/recipes/${recipe.uid}/share`)).toHaveLength(1);
    expect((await ws.recipes.get(recipe.uid))?.share).toBeNull();
  });

  it('offline: explains it and nothing can be created', async () => {
    const recipe = await syncedRecipe();
    await open(recipe.uid);
    ui().network = { connected: false, serverReachable: false };
    const dialog = await openDialog();

    expect(within(dialog).getByText(/Sin conexión\. Para compartir la receta/)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Crear enlace' })).toBeDisabled();
  });

  it('a recipe not sent yet: says to wait for the sync', async () => {
    const recipe = await ws.recipes.save(draft({ name: 'Guacamole' }));
    await open(recipe.uid);
    const dialog = await openDialog();

    expect(
      within(dialog).getByText(/La receta todavía no llega al servidor\./),
    ).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Crear enlace' })).toBeDisabled();
    expect(ws.server.callsTo('PUT', `/recipes/${recipe.uid}/share`)).toEqual([]);
  });

  it('a copy of somebody else recipe can be shared too', async () => {
    const mole = ws.server.publishForeign({ name: 'Guacamole' });
    const copy = await ws.recipeCopies.save(mole);
    await open(copy.uid);
    const dialog = await openDialog();

    await user.click(within(dialog).getByRole('button', { name: 'Crear enlace' }));

    expect(
      await within(dialog).findByRole('textbox', { name: 'Enlace de la receta' }),
    ).toBeInTheDocument();
  });
});
