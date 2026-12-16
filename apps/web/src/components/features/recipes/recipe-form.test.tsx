import { MEAL_TYPE_SEED, type OutboxOperation } from '@despensa/shared';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastRegion } from '@/components/ui';
import type { LocalImageRow, LocalRecipe } from '@/data';
import type * as HooksModule from '@/data/hooks/index';
import type * as PlatformModule from '@/platform';
import { draft, line, type TestWorkspace } from '@/test/harness';
import { createUiState, openUiWorkspace, workspaceOf } from '@/test/ui-workspace';
import { RecipeForm } from './recipe-form';

const state = vi.hoisted(() => ({ current: null as unknown }));
const ui = () => state.current as ReturnType<typeof createUiState>;

vi.mock('@/data/hooks/index', async (importOriginal) => ({
  ...(await importOriginal<typeof HooksModule>()),
  useWorkspace: () => workspaceOf(ui()),
  useNetwork: () => ui().network,
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ui().router,
  useSearchParams: () => ui().search,
  usePathname: () => '/recetas/nueva/',
}));

vi.mock('next/link', () => ({
  default: ({ href, children, ...props }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

vi.mock('@/platform', async (importOriginal) => ({
  ...(await importOriginal<typeof PlatformModule>()),
  canTakePhoto: () => false,
  prepareRecipeImage: vi.fn(async (file: Blob) => ({
    blob: file,
    contentType: 'image/webp',
    width: 1600,
    height: 1200,
  })),
}));

function renderForm(recipe?: LocalRecipe) {
  return render(
    <>
      <RecipeForm recipe={recipe} />
      <ToastRegion />
    </>,
  );
}

/** Fills everything a valid recipe needs, the way a person would. */
async function fillValidRecipe(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText('Nombre'), 'Salsa verde');
  await user.click(await screen.findByRole('checkbox', { name: 'Comida' }));
  const row = screen.getByRole('group', { name: 'Ingrediente 1' });
  await user.type(within(row).getByLabelText('Cantidad'), '1 1/2');
  await user.type(within(row).getByRole('combobox', { name: 'Unidad' }), 'tazas');
  await user.type(within(row).getByRole('combobox', { name: 'Ingrediente' }), 'Tomate verde');
  await user.type(screen.getByLabelText('Descripción del paso 1'), 'Asa y licúa.');
}

/** The error summary; toasts of earlier tests are alerts too, so it is found by its title. */
async function findSummary(): Promise<HTMLElement> {
  const title = await screen.findByText(/^Revisa \d+ campos?$/);
  const summary = title.closest<HTMLElement>('[role="alert"]');
  if (!summary) throw new Error('The summary is not announced as an alert.');
  return summary;
}

// These cases type whole recipes key by key; they need more than the default 5 s
// when the suite runs in parallel.
describe('RecipeForm', { timeout: 30_000 }, () => {
  let ws: TestWorkspace;

  const recipes = () => ws.store.query<LocalRecipe>('recipes');
  const outbox = () => ws.store.query<OutboxOperation>('outbox', { orderBy: 'createdAt' });

  beforeEach(async () => {
    state.current = createUiState();
    ws = await openUiWorkspace(ui());
    URL.createObjectURL = vi.fn(() => 'blob:preview');
    URL.revokeObjectURL = vi.fn();
  });

  afterEach(async () => {
    await ws.store.destroy();
  });

  it('has every control of a recipe, labelled', async () => {
    renderForm();

    expect(screen.getByLabelText('Nombre')).toBeRequired();
    expect(screen.getByRole('radiogroup', { name: 'Visibilidad' })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Privada' })).toBeChecked();
    expect(screen.getByRole('textbox', { name: 'Raciones' })).toHaveValue('4');
    expect(await screen.findByRole('checkbox', { name: 'Desayuno' })).toBeInTheDocument();
    expect(screen.getAllByRole('checkbox')).toHaveLength(MEAL_TYPE_SEED.length);
    expect(screen.getByRole('group', { name: /Duración/ })).toBeInTheDocument();
    expect(screen.getByRole('radiogroup', { name: 'Dificultad' })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Económico' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Elegir archivo' })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Ingrediente 1' })).toBeInTheDocument();
    expect(screen.getByLabelText('Descripción del paso 1')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Guardar receta' })).toBeInTheDocument();
  });

  describe('create', () => {
    it('saves the recipe on the device, queues it and goes to its page', async () => {
      const user = userEvent.setup();
      renderForm();
      await fillValidRecipe(user);

      await user.click(screen.getByRole('button', { name: 'Guardar receta' }));

      await waitFor(() => expect(ui().router.replace).toHaveBeenCalled());
      const [saved] = await recipes();
      expect(saved).toMatchObject({
        name: 'Salsa verde',
        visibility: 'private',
        servings: 4,
        mealTypes: ['comida'],
        durationMinutes: null,
        difficulty: null,
        cost: null,
        syncState: 'pending',
        steps: [{ text: 'Asa y licúa.' }],
      });
      // "tazas" is the plural of a catalog unit; "Tomate verde" a catalog ingredient.
      expect(saved?.ingredients[0]).toMatchObject({
        ingredientName: 'Tomate verde',
        quantity: { num: 3, den: 2, text: '1 1/2' },
        unitName: 'Taza',
      });
      expect((await outbox()).map((op) => op.entity)).toEqual(['recipe']);
      expect(ui().router.replace).toHaveBeenCalledWith(`/recetas/ver/?id=${saved?.uid}`);
      expect(await screen.findByText('Receta guardada')).toBeInTheDocument();
    });

    it('creates the ingredient, unit and store typed as new, before the recipe', async () => {
      const user = userEvent.setup();
      renderForm();
      await user.type(screen.getByLabelText('Nombre'), 'Salsa de la casa');
      await user.click(await screen.findByRole('checkbox', { name: 'Cena' }));
      const row = screen.getByRole('group', { name: 'Ingrediente 1' });
      await user.type(within(row).getByLabelText('Cantidad'), '3');
      await user.type(within(row).getByRole('combobox', { name: 'Unidad' }), 'Manojito');
      const ingredient = within(row).getByRole('combobox', { name: 'Ingrediente' });
      await user.type(ingredient, 'Chile de mi huerto');
      // Keyboard only: up to the "add" row, Enter.
      await user.keyboard('{ArrowUp}{Enter}');
      expect(ingredient).toHaveValue('Chile de mi huerto');
      await user.type(within(row).getByRole('combobox', { name: /Dónde comprar/ }), 'Tianguis');
      await user.type(screen.getByLabelText('Descripción del paso 1'), 'Muele todo.');

      await user.click(screen.getByRole('button', { name: 'Guardar receta' }));

      await waitFor(() => expect(ui().router.replace).toHaveBeenCalled());
      expect((await outbox()).map((op) => op.entity)).toEqual([
        'ingredient',
        'unit',
        'store',
        'recipe',
      ]);
      const [saved] = await recipes();
      expect(saved?.ingredients[0]).toMatchObject({
        ingredientName: 'Chile de mi huerto',
        unitName: 'Manojito',
        storeName: 'Tianguis',
      });
    });

    it('works without a connection and says the recipe will be sent later', async () => {
      const user = userEvent.setup();
      ui().network = { connected: false, serverReachable: false };
      renderForm();
      await fillValidRecipe(user);

      await user.click(screen.getByRole('button', { name: 'Guardar receta' }));

      expect(
        await screen.findByText('Receta guardada en este dispositivo. Se enviará al reconectar.'),
      ).toBeInTheDocument();
      expect(await recipes()).toMatchObject([{ name: 'Salsa verde', syncState: 'pending' }]);
      expect(await outbox()).toHaveLength(1);
      // Nothing was asked of the server.
      expect(ws.server.calls).toHaveLength(0);
    });

    it('keeps the picture chosen with the recipe', async () => {
      const user = userEvent.setup();
      const { container } = renderForm();
      await fillValidRecipe(user);
      const input = container.querySelector<HTMLInputElement>('input[type="file"]');
      fireEvent.change(input as HTMLInputElement, {
        target: { files: [new File([new Uint8Array(2048)], 'salsa.jpg', { type: 'image/jpeg' })] },
      });
      // The preview is named after the recipe.
      expect(await screen.findByRole('img', { name: 'Salsa verde' })).toHaveAttribute(
        'src',
        'blob:preview',
      );

      await user.click(screen.getByRole('button', { name: 'Guardar receta' }));

      await waitFor(() => expect(ui().router.replace).toHaveBeenCalled());
      const [image] = await ws.store.query<LocalImageRow>('images');
      expect(image).toMatchObject({ status: 'pending', contentType: 'image/webp' });
      expect(image?.blob.size).toBe(2048);
      expect((await outbox()).map((op) => op.type)).toEqual(['upsert', 'image']);
    });

    it('removing the chosen picture can be undone', async () => {
      const user = userEvent.setup();
      const { container } = renderForm();
      const input = container.querySelector<HTMLInputElement>('input[type="file"]');
      fireEvent.change(input as HTMLInputElement, {
        target: { files: [new File([new Uint8Array(10)], 'salsa.png', { type: 'image/png' })] },
      });
      await screen.findByRole('img', { name: 'Foto de la receta' });

      await user.click(screen.getByRole('button', { name: 'Quitar' }));
      expect(screen.queryByRole('img', { name: 'Foto de la receta' })).not.toBeInTheDocument();
      expect(await screen.findByText('Foto quitada')).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Deshacer' }));

      expect(await screen.findByRole('img', { name: 'Foto de la receta' })).toBeInTheDocument();
    });
  });

  describe('validation', () => {
    it('on an invalid submit: a summary, focus on the first field to fix, nothing saved', async () => {
      const user = userEvent.setup();
      renderForm();

      await user.click(screen.getByRole('button', { name: 'Guardar receta' }));

      const summary = await findSummary();
      expect(within(summary).getByText('Revisa 6 campos')).toBeInTheDocument();
      const links = within(summary)
        .getAllByRole('link')
        .map((link) => link.textContent);
      expect(links).toEqual([
        'Escribe el nombre de la receta.',
        'Elige al menos un tipo de comida.',
        'Ingrediente 1: escribe una cantidad',
        'Ingrediente 1: elige o escribe la unidad',
        'Ingrediente 1: escribe el ingrediente',
        'Paso 1: describe este paso o elimínalo',
      ]);
      await waitFor(() => expect(screen.getByLabelText('Nombre')).toHaveFocus());
      expect(screen.getByLabelText('Nombre')).toBeInvalid();
      expect(await recipes()).toEqual([]);
      expect(ui().router.replace).not.toHaveBeenCalled();
    });

    it('the links of the summary take to their field, and errors go as they are fixed', async () => {
      const user = userEvent.setup();
      renderForm();
      await user.click(screen.getByRole('button', { name: 'Guardar receta' }));
      const summary = await findSummary();

      await user.click(
        within(summary).getByRole('link', { name: 'Ingrediente 1: escribe una cantidad' }),
      );
      const quantity = within(screen.getByRole('group', { name: 'Ingrediente 1' })).getByLabelText(
        'Cantidad',
      );
      expect(quantity).toHaveFocus();
      expect(quantity).toBeInvalid();

      await user.keyboard('2');

      expect(quantity).not.toBeInvalid();
      expect(screen.getByText('Revisa 5 campos')).toBeInTheDocument();
      expect(
        screen.queryByRole('link', { name: 'Ingrediente 1: escribe una cantidad' }),
      ).not.toBeInTheDocument();
    });

    it('names the row of a quantity that cannot be read', async () => {
      const user = userEvent.setup();
      renderForm();
      await fillValidRecipe(user);
      await user.click(screen.getByRole('button', { name: 'Agregar ingrediente' }));
      const second = screen.getByRole('group', { name: 'Ingrediente 2' });
      await waitFor(() => expect(within(second).getByLabelText('Cantidad')).toHaveFocus());
      await user.keyboard('un poco');
      await user.type(within(second).getByRole('combobox', { name: 'Unidad' }), 'pizca');
      await user.type(within(second).getByRole('combobox', { name: 'Ingrediente' }), 'sal');

      await user.click(screen.getByRole('button', { name: 'Guardar receta' }));

      const summary = await findSummary();
      expect(
        within(summary)
          .getAllByRole('link')
          .map((link) => link.textContent),
      ).toEqual(['Ingrediente 2: escribe una cantidad como 2, 1/2, 1.5 o 1 1/4']);
      await waitFor(() => expect(within(second).getByLabelText('Cantidad')).toHaveFocus());
      expect(await recipes()).toEqual([]);
    });

    it('ignores an ingredient row left blank at the end', async () => {
      const user = userEvent.setup();
      renderForm();
      await fillValidRecipe(user);
      await user.click(screen.getByRole('button', { name: 'Agregar ingrediente' }));

      await user.click(screen.getByRole('button', { name: 'Guardar receta' }));

      await waitFor(() => expect(ui().router.replace).toHaveBeenCalled());
      expect((await recipes())[0]?.ingredients).toHaveLength(1);
    });
  });

  describe('edit', () => {
    it('starts from the stored recipe and replaces it', async () => {
      const user = userEvent.setup();
      const stored = await ws.recipes.save(
        draft({
          name: 'Guacamole',
          durationMinutes: 75,
          difficulty: 'easy',
          cost: 'low',
          ingredients: [line('Aguacate', '2', 'Pieza', 'Mercado')],
          steps: [{ text: 'Machaca.' }, { text: 'Sirve.' }],
        }),
      );
      await ws.engine.runCycle();
      renderForm((await ws.recipes.get(stored.uid)) as LocalRecipe);

      expect(screen.getByLabelText('Nombre')).toHaveValue('Guacamole');
      expect(screen.getByLabelText('Horas')).toHaveValue('1');
      expect(screen.getByLabelText('Minutos')).toHaveValue('15');
      expect(screen.getByRole('radio', { name: 'Fácil' })).toBeChecked();
      expect(screen.getByRole('radio', { name: 'Económico' })).toBeChecked();
      expect(await screen.findByRole('checkbox', { name: 'Cena' })).toBeChecked();
      const row = screen.getByRole('group', { name: 'Ingrediente 1' });
      expect(within(row).getByLabelText('Cantidad')).toHaveValue('2');
      expect(within(row).getByRole('combobox', { name: 'Unidad' })).toHaveValue('Pieza');
      expect(within(row).getByRole('combobox', { name: 'Ingrediente' })).toHaveValue('Aguacate');
      expect(within(row).getByRole('combobox', { name: /Dónde comprar/ })).toHaveValue('Mercado');
      expect(screen.getByLabelText('Descripción del paso 2')).toHaveValue('Sirve.');

      await user.clear(screen.getByLabelText('Nombre'));
      await user.type(screen.getByLabelText('Nombre'), 'Guacamole con chile');
      await user.click(screen.getByRole('button', { name: 'Subir paso 2' }));
      await user.click(screen.getByRole('button', { name: 'Guardar receta' }));

      await waitFor(() =>
        expect(ui().router.replace).toHaveBeenCalledWith(`/recetas/ver/?id=${stored.uid}`),
      );
      expect(await ws.recipes.get(stored.uid)).toMatchObject({
        name: 'Guacamole con chile',
        version: 1,
        syncState: 'pending',
        steps: [{ text: 'Sirve.' }, { text: 'Machaca.' }],
      });
      expect(await outbox()).toMatchObject([{ entity: 'recipe', type: 'upsert', baseVersion: 1 }]);
    });

    it('warns that making a public recipe private takes it out of Buscar', async () => {
      const user = userEvent.setup();
      const stored = await ws.recipes.save(draft({ visibility: 'public' }));
      renderForm(stored);

      expect(screen.queryByText('Dejará de ser pública')).not.toBeInTheDocument();
      await user.click(screen.getByRole('radio', { name: 'Privada' }));

      expect(screen.getByText('Dejará de ser pública')).toBeInTheDocument();
      expect(
        screen.getByText('Ya no aparecerá en Buscar. Quienes guardaron una copia la conservan.'),
      ).toBeInTheDocument();
    });

    describe('a public recipe the server already has, switched to private', () => {
      const QUESTION = '¿Hacer privada «Guacamole»?';
      const syncedPublic = async () => {
        const saved = await ws.recipes.save(draft({ visibility: 'public' }));
        await ws.engine.runCycle();
        const stored = await ws.store.get<LocalRecipe>('recipes', saved.uid);
        if (!stored) throw new Error('The recipe was not stored.');
        return stored;
      };

      it('asks before saving, and saves nothing on "Seguir editando"', async () => {
        const user = userEvent.setup();
        const stored = await syncedPublic();
        renderForm(stored);

        await user.click(screen.getByRole('radio', { name: 'Privada' }));
        await user.click(screen.getByRole('button', { name: 'Guardar receta' }));

        const dialog = await screen.findByRole('alertdialog', { name: QUESTION });
        expect(dialog).toHaveTextContent(
          'Ya no aparecerá en Buscar. Quienes guardaron una copia la conservan',
        );
        const stay = within(dialog).getByRole('button', { name: 'Seguir editando' });
        expect(stay).toHaveFocus();
        await user.click(stay);

        await waitFor(() =>
          expect(screen.queryByRole('alertdialog', { name: QUESTION })).not.toBeInTheDocument(),
        );
        expect(await ws.outbox()).toEqual([]);
        expect((await ws.store.get<LocalRecipe>('recipes', stored.uid))?.visibility).toBe('public');
        expect(ui().router.replace).not.toHaveBeenCalled();
        // The form is still there with the change, ready to be saved or undone.
        expect(screen.getByRole('radio', { name: 'Privada' })).toBeChecked();
      });

      it('saves as private once confirmed', async () => {
        const user = userEvent.setup();
        const stored = await syncedPublic();
        renderForm(stored);

        await user.click(screen.getByRole('radio', { name: 'Privada' }));
        await user.click(screen.getByRole('button', { name: 'Guardar receta' }));
        const dialog = await screen.findByRole('alertdialog', { name: QUESTION });
        await user.click(within(dialog).getByRole('button', { name: 'Hacer privada y guardar' }));

        await waitFor(() =>
          expect(ui().router.replace).toHaveBeenCalledWith(`/recetas/ver/?id=${stored.uid}`),
        );
        expect((await ws.store.get<LocalRecipe>('recipes', stored.uid))?.visibility).toBe(
          'private',
        );
        expect(await ws.outbox()).toMatchObject([
          { entity: 'recipe', type: 'upsert', payload: { visibility: 'private' } },
        ]);
      });

      it('does not ask when the form has errors: those come first', async () => {
        const user = userEvent.setup();
        const stored = await syncedPublic();
        renderForm(stored);

        await user.click(screen.getByRole('radio', { name: 'Privada' }));
        await user.clear(screen.getByLabelText('Nombre'));
        await user.click(screen.getByRole('button', { name: 'Guardar receta' }));

        await findSummary();
        expect(
          screen.queryByRole('alertdialog', { name: /Hacer privada/ }),
        ).not.toBeInTheDocument();
      });
    });

    it('does not ask when nobody can have saved it: never sent, or already private', async () => {
      const user = userEvent.setup();
      const neverSent = await ws.recipes.save(draft({ visibility: 'public' }));
      renderForm(neverSent);

      await user.click(screen.getByRole('radio', { name: 'Privada' }));
      await user.click(screen.getByRole('button', { name: 'Guardar receta' }));

      await waitFor(() => expect(ui().router.replace).toHaveBeenCalled());
      expect(screen.queryByRole('alertdialog', { name: /Hacer privada/ })).not.toBeInTheDocument();
      expect((await ws.store.get<LocalRecipe>('recipes', neverSent.uid))?.visibility).toBe(
        'private',
      );
    });

    it('making a private recipe public needs no confirmation', async () => {
      const user = userEvent.setup();
      const saved = await ws.recipes.save(draft({ visibility: 'private' }));
      await ws.engine.runCycle();
      const stored = await ws.store.get<LocalRecipe>('recipes', saved.uid);
      renderForm(stored);

      await user.click(screen.getByRole('radio', { name: 'Pública' }));
      expect(
        screen.getByText('Cualquier persona podrá encontrarla en Buscar y guardar una copia.'),
      ).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Guardar receta' }));

      await waitFor(() => expect(ui().router.replace).toHaveBeenCalled());
      expect((await ws.store.get<LocalRecipe>('recipes', saved.uid))?.visibility).toBe('public');
    });

    it('leaves a line without store when its store was deleted', async () => {
      const stored = await ws.recipes.save(
        draft({ ingredients: [line('Aguacate', '2', 'Pieza', 'Mercado')] }),
      );
      await ws.stores.remove(stored.ingredients[0]?.storeUid ?? '');
      renderForm(stored);

      const row = screen.getByRole('group', { name: 'Ingrediente 1' });
      await waitFor(() =>
        expect(within(row).getByRole('combobox', { name: /Dónde comprar/ })).toHaveValue(''),
      );
    });
  });

  describe('unsaved changes', () => {
    it('asks before leaving with changes and stays on "Seguir editando"', async () => {
      const user = userEvent.setup();
      renderForm();
      await user.type(screen.getByLabelText('Nombre'), 'A medias');

      await user.click(screen.getByRole('button', { name: 'Cancelar' }));

      const dialog = await screen.findByRole('dialog', { name: '¿Salir sin guardar?' });
      expect(within(dialog).getByText('Perderás los cambios de esta receta.')).toBeInTheDocument();
      await user.click(within(dialog).getByRole('button', { name: 'Seguir editando' }));

      expect(ui().router.push).not.toHaveBeenCalled();
      expect(screen.getByLabelText('Nombre')).toHaveValue('A medias');
    });

    it('leaves on "Salir sin guardar" and saves nothing', async () => {
      const user = userEvent.setup();
      renderForm();
      await user.type(screen.getByLabelText('Nombre'), 'A medias');
      await user.click(screen.getByRole('button', { name: 'Cancelar' }));

      await user.click(await screen.findByRole('button', { name: 'Salir sin guardar' }));

      await waitFor(() => expect(ui().router.push).toHaveBeenCalledWith('/recetas/'));
      expect(await recipes()).toEqual([]);
    });

    it('does not ask when nothing was changed', async () => {
      const user = userEvent.setup();
      renderForm();

      await user.click(screen.getByRole('button', { name: 'Cancelar' }));

      await waitFor(() => expect(ui().router.push).toHaveBeenCalledWith('/recetas/'));
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    it('asks the browser to confirm closing the tab only while there are changes', async () => {
      const user = userEvent.setup();
      renderForm();

      const clean = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(clean);
      expect(clean.defaultPrevented).toBe(false);

      await user.type(screen.getByLabelText('Nombre'), 'A medias');
      const dirty = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(dirty);
      expect(dirty.defaultPrevented).toBe(true);
    });
  });

  describe('video (TASKS O.4)', () => {
    // The label ends in "(opcional)"; jsdom joins it without the space a browser keeps.
    const VIDEO_LABEL = /^Enlace de YouTube/;
    const WATCH = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';

    it('comes after Preparación, optional, with help on the accepted links', () => {
      renderForm();

      const headings = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);
      expect(headings.slice(-2)).toEqual(['Preparación', 'Video']);
      const field = screen.getByRole('textbox', { name: VIDEO_LABEL });
      expect(field).not.toBeRequired();
      expect(field).toHaveAttribute('type', 'url');
      expect(field).toHaveAccessibleDescription(
        /youtube\.com\/watch, youtu\.be y youtube\.com\/shorts/,
      );
      expect(screen.queryByRole('button', { name: 'Quitar video' })).not.toBeInTheDocument();
    });

    it('shows a recognized link the way it is saved, and saves it with the recipe', async () => {
      const user = userEvent.setup();
      renderForm();
      await fillValidRecipe(user);
      const field = screen.getByRole('textbox', { name: VIDEO_LABEL });

      await user.type(field, 'youtu.be/dQw4w9WgXcQ?si=abc');
      await user.tab();

      expect(field).toHaveValue(WATCH);
      expect(field).toBeValid();
      await user.click(screen.getByRole('button', { name: 'Guardar receta' }));

      await waitFor(() => expect(ui().router.replace).toHaveBeenCalled());
      const [saved] = await recipes();
      expect(saved?.videoUrl).toBe(WATCH);
      const [operation] = (await outbox()).filter((op) => op.entity === 'recipe');
      expect(operation?.payload).toMatchObject({ videoUrl: WATCH });
    });

    it('a link that is not YouTube: error when leaving the field, in the summary, focus on it', async () => {
      const user = userEvent.setup();
      renderForm();
      await fillValidRecipe(user);
      const field = screen.getByRole('textbox', { name: VIDEO_LABEL });
      const message = 'Pega un enlace de un video de YouTube (youtube.com o youtu.be).';

      await user.type(field, 'https://vimeo.com/12345');
      await user.tab();

      expect(field).toBeInvalid();
      expect(field).toHaveAccessibleDescription(message);
      // What was typed stays.
      expect(field).toHaveValue('https://vimeo.com/12345');

      await user.click(screen.getByRole('button', { name: 'Guardar receta' }));
      const summary = await findSummary();
      expect(within(summary).getByText('Revisa 1 campo')).toBeInTheDocument();
      expect(within(summary).getByRole('link', { name: message })).toBeInTheDocument();
      await waitFor(() => expect(field).toHaveFocus());
      expect(await recipes()).toEqual([]);
    });

    it('editing: starts from the stored video; "Quitar video" clears it and saves none', async () => {
      const user = userEvent.setup();
      const stored = await ws.recipes.save(draft({ videoUrl: 'youtube.com/shorts/dQw4w9WgXcQ' }));
      expect(stored.videoUrl).toBe(WATCH);
      renderForm((await ws.recipes.get(stored.uid)) as LocalRecipe);
      const field = screen.getByRole('textbox', { name: VIDEO_LABEL });
      expect(field).toHaveValue(WATCH);

      await user.click(screen.getByRole('button', { name: 'Quitar video' }));

      expect(field).toHaveValue('');
      expect(field).toHaveFocus();
      expect(screen.queryByRole('button', { name: 'Quitar video' })).not.toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Guardar receta' }));
      await waitFor(() => expect(ui().router.replace).toHaveBeenCalled());
      expect((await ws.recipes.get(stored.uid))?.videoUrl).toBeNull();
    });

    it('a recipe stored before videos existed opens with the field empty', async () => {
      const stored = await ws.recipes.save(draft());
      const { videoUrl: _dropped, ...old } = (await ws.recipes.get(stored.uid)) as LocalRecipe;
      renderForm(old as LocalRecipe);

      expect(screen.getByRole('textbox', { name: VIDEO_LABEL })).toHaveValue('');
    });

    it('a pasted link counts as an unsaved change', async () => {
      const user = userEvent.setup();
      renderForm();
      await user.type(screen.getByRole('textbox', { name: VIDEO_LABEL }), WATCH);

      await user.click(screen.getByRole('button', { name: 'Cancelar' }));

      expect(
        await screen.findByRole('dialog', { name: '¿Salir sin guardar?' }),
      ).toBeInTheDocument();
      expect(ui().router.push).not.toHaveBeenCalled();
    });

    it('works offline: it is only text', async () => {
      const user = userEvent.setup();
      ui().network = { connected: false, serverReachable: false };
      renderForm();
      await fillValidRecipe(user);
      await user.type(screen.getByRole('textbox', { name: VIDEO_LABEL }), WATCH);

      await user.click(screen.getByRole('button', { name: 'Guardar receta' }));

      await waitFor(() => expect(ui().router.replace).toHaveBeenCalled());
      const [saved] = await recipes();
      expect(saved).toMatchObject({ videoUrl: WATCH, syncState: 'pending' });
    });
  });
});
