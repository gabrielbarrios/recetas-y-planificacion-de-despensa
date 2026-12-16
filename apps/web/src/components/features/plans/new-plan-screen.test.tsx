import { addDays, formatDayName, localDateKey, proposePlanName } from '@despensa/shared';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastRegion } from '@/components/ui';
import type { LocalPlan } from '@/data';
import type * as HooksModule from '@/data/hooks/index';
import type { TestWorkspace } from '@/test/harness';
import { createUiState, openUiWorkspace, workspaceOf } from '@/test/ui-workspace';
import { NewPlanScreen } from './new-plan-screen';
import { NO_FILTERS, addRecipe } from './plan-test-support';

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
  usePathname: () => '/despensa/nuevo/',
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
const dinnerToday = `Cena del ${formatDayName(today)}`;

describe('NewPlanScreen', () => {
  let ws: TestWorkspace;
  let user: ReturnType<typeof userEvent.setup>;

  const show = () =>
    render(
      <>
        <NewPlanScreen />
        <ToastRegion />
      </>,
    );
  const draftNow = () => ws.planDrafts.current();
  /** Step 1 for a plan of the given type with the given meal types, up to "Generar plan". */
  const configure = async (type: string, mealTypes: string[]) => {
    await screen.findByRole('heading', { name: 'Configura tu plan' });
    await user.click(screen.getByRole('radio', { name: type }));
    for (const name of mealTypes) await user.click(screen.getByRole('checkbox', { name }));
    await user.click(screen.getByRole('button', { name: 'Generar plan' }));
  };
  const slot = (name: string) => screen.getByRole('group', { name });

  beforeEach(async () => {
    state.current = createUiState();
    ws = await openUiWorkspace(ui());
    user = userEvent.setup();
  });

  afterEach(async () => {
    await ws.store.destroy();
  });

  it('without recipes: invites to create one first', async () => {
    show();

    expect(await screen.findByText('Primero necesitas recetas')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Crear receta' })).toHaveAttribute(
      'href',
      '/recetas/nueva/',
    );
    expect(screen.queryByRole('button', { name: 'Generar plan' })).not.toBeInTheDocument();
  });

  describe('step 1 · configure', () => {
    beforeEach(async () => {
      await addRecipe(ws, 'Sopa de fideo');
    });

    it('starts with a week from today and a proposed name that follows type and dates', async () => {
      show();

      const name = await screen.findByLabelText('Nombre del plan');
      const week = proposePlanName('week', today, addDays(today, 6));
      expect(screen.getByRole('radio', { name: 'Una semana' })).toBeChecked();
      expect(screen.getByLabelText('Empieza')).toHaveValue(today);
      expect(name).toHaveValue(week);
      expect(screen.queryByLabelText('Termina')).not.toBeInTheDocument();

      await user.click(screen.getByRole('radio', { name: 'Un día' }));
      expect(name).toHaveValue(proposePlanName('day', today, today));

      const start = addDays(today, 10);
      fireEvent.change(screen.getByLabelText('Empieza'), { target: { value: start } });
      expect(name).toHaveValue(proposePlanName('day', start, start));

      // Once the user writes a name, it stays.
      await user.clear(name);
      await user.type(name, 'Cumpleaños');
      await user.click(screen.getByRole('radio', { name: 'Una semana' }));
      expect(name).toHaveValue('Cumpleaños');
    });

    it('asks for at least one meal type and a name, with a summary that takes the focus', async () => {
      show();
      const name = await screen.findByLabelText('Nombre del plan');
      await user.clear(name);

      await user.click(screen.getByRole('button', { name: 'Generar plan' }));

      const summary = await screen.findByText('Revisa 2 campos');
      await waitFor(() => expect(summary.closest('[tabindex="-1"]')).toHaveFocus());
      expect(screen.getAllByText('Elige al menos un tipo de comida.').length).toBeGreaterThan(0);
      expect(screen.getAllByText('Escribe el nombre del plan.').length).toBeGreaterThan(0);
      expect(await draftNow()).toBeNull();
    });

    it('a custom range asks for an end date inside 31 days', async () => {
      show();
      await screen.findByRole('heading', { name: 'Configura tu plan' });
      await user.click(screen.getByRole('radio', { name: 'Rango personalizado' }));
      await user.click(screen.getByRole('checkbox', { name: 'Cena' }));
      const end = screen.getByLabelText('Termina');
      expect(end).toHaveAttribute('min', today);
      expect(end).toHaveAttribute('max', addDays(today, 30));

      fireEvent.change(end, { target: { value: addDays(today, 31) } });
      await user.click(screen.getByRole('button', { name: 'Generar plan' }));
      expect(
        (await screen.findAllByText('Un plan puede durar como máximo 31 días.')).length,
      ).toBeGreaterThan(0);

      fireEvent.change(end, { target: { value: addDays(today, -1) } });
      await user.click(screen.getByRole('button', { name: 'Generar plan' }));
      expect(
        (await screen.findAllByText('La fecha final no puede ser anterior a la inicial.')).length,
      ).toBeGreaterThan(0);
      expect(end).toHaveAccessibleDescription('La fecha final no puede ser anterior a la inicial.');

      fireEvent.change(end, { target: { value: addDays(today, 30) } });
      await user.click(screen.getByRole('button', { name: 'Generar plan' }));
      expect(
        await screen.findByRole('heading', { name: 'No hay suficientes recetas distintas' }),
      ).toBeInTheDocument();
    });
  });

  describe('step 2 · generate', () => {
    it('with enough recipes goes straight to the review and announces it', async () => {
      await addRecipe(ws, 'Sopa de fideo');
      show();

      await configure('Un día', ['Cena']);

      const heading = await screen.findByRole('heading', { name: 'Revisa tu plan' });
      await waitFor(() => expect(heading).toHaveFocus());
      expect(screen.getByText('Plan generado: 1 comida en 1 día')).toBeInTheDocument();
      expect(within(slot(dinnerToday)).getByRole('link', { name: 'Sopa de fideo' })).toBeVisible();
    });

    it('shortage: says how many are missing and for what, and lets continue with repetitions', async () => {
      for (const name of ['Sopa', 'Tacos', 'Mole']) await addRecipe(ws, name);
      for (let index = 1; index <= 7; index += 1)
        await addRecipe(ws, `Comida ${index}`, ['comida']);
      show();

      await configure('Una semana', ['Comida', 'Cena']);

      const heading = await screen.findByRole('heading', {
        name: 'No hay suficientes recetas distintas',
      });
      await waitFor(() => expect(heading).toHaveFocus());
      expect(
        screen.getByText('Faltan 4 recetas para llenar el plan sin repetir'),
      ).toBeInTheDocument();
      expect(screen.getByText('Cena: faltan 4 de 7')).toBeInTheDocument();
      expect(screen.queryByText(/Comida: falta/)).not.toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'Continuar con repeticiones' }));

      await screen.findByRole('heading', { name: 'Revisa tu plan' });
      expect(
        screen.getByText('Algunas recetas se repiten porque no había suficientes distintas.'),
      ).toBeInTheDocument();
      const saved = await waitFor(async () => {
        const draft = await draftNow();
        expect(draft?.step).toBe('review');
        return draft;
      });
      expect(saved?.meals).toHaveLength(14);
      expect(saved?.meals?.every((meal) => meal.recipeUid !== null)).toBe(true);
      const dinners = saved?.meals?.filter((meal) => meal.mealType === 'cena') ?? [];
      expect(new Set(dinners.map((meal) => meal.recipeUid)).size).toBe(3);
      const lunches = saved?.meals?.filter((meal) => meal.mealType === 'comida') ?? [];
      expect(new Set(lunches.map((meal) => meal.recipeUid)).size).toBe(7);
    });

    it('shortage: "Modificar filtros" goes back to the configuration, kept as it was', async () => {
      await addRecipe(ws, 'Sopa');
      await addRecipe(ws, 'Tacos');
      show();
      await configure('Una semana', ['Cena']);
      await screen.findByText('Faltan 5 recetas para llenar el plan sin repetir');

      await user.click(screen.getByRole('button', { name: 'Modificar filtros' }));

      const heading = await screen.findByRole('heading', { name: 'Configura tu plan' });
      await waitFor(() => expect(heading).toHaveFocus());
      expect(screen.getByRole('radio', { name: 'Una semana' })).toBeChecked();
      expect(screen.getByRole('checkbox', { name: 'Cena' })).toBeChecked();
    });

    it('filters leave out recipes: a one-day plan that no recipe fits explains why', async () => {
      await addRecipe(ws, 'Sopa');
      show();
      await screen.findByRole('heading', { name: 'Configura tu plan' });
      await user.click(screen.getByRole('checkbox', { name: 'Difícil' }));

      await configure('Un día', ['Cena']);

      expect(
        await screen.findByRole('heading', { name: 'Te faltan recetas para este plan' }),
      ).toBeInTheDocument();
      expect(screen.getByText(/Ninguna receta de Cena cumple los filtros\./)).toBeInTheDocument();
      expect(screen.getByRole('link', { name: 'Crear receta' })).toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: 'Continuar con repeticiones' }),
      ).not.toBeInTheDocument();
    });

    it('a meal type without recipes leaves its slots empty and says so', async () => {
      await addRecipe(ws, 'Sopa');
      show();

      await configure('Un día', ['Comida', 'Cena']);

      await screen.findByRole('heading', { name: 'Revisa tu plan' });
      expect(screen.getByText(/No hay recetas de Comida\./)).toBeInTheDocument();
      const lunch = slot(`Comida del ${formatDayName(today)}`);
      expect(within(lunch).getByText('Sin receta')).toBeInTheDocument();
      expect(
        within(lunch).getByRole('button', { name: /^Generar otra receta para Comida/ }),
      ).toBeDisabled();
      expect(within(slot(dinnerToday)).getByRole('link', { name: 'Sopa' })).toBeInTheDocument();
    });
  });

  describe('step 3 · review', () => {
    it('"Generar otra" changes only that slot and announces it', async () => {
      await addRecipe(ws, 'Sopa');
      await addRecipe(ws, 'Tacos');
      await addRecipe(ws, 'Chilaquiles', ['desayuno']);
      show();
      await configure('Un día', ['Desayuno', 'Cena']);
      await screen.findByRole('heading', { name: 'Revisa tu plan' });
      const dinner = slot(dinnerToday);
      const before = within(dinner).getByRole('link').textContent;
      const other = before === 'Sopa' ? 'Tacos' : 'Sopa';

      const shuffle = within(dinner).getByRole('button', {
        name: `Generar otra receta para ${dinnerToday}`,
      });
      await user.click(shuffle);

      expect(await within(dinner).findByRole('link', { name: other })).toBeInTheDocument();
      expect(screen.getByText(`${dinnerToday}: ahora es ${other}`)).toBeInTheDocument();
      expect(shuffle).toHaveFocus();
      // Breakfast was not touched, and has no alternative.
      const breakfast = slot(`Desayuno del ${formatDayName(today)}`);
      expect(within(breakfast).getByRole('link', { name: 'Chilaquiles' })).toBeInTheDocument();
      expect(
        within(breakfast).getByRole('button', { name: /^Generar otra receta/ }),
      ).toBeDisabled();
      await waitFor(async () => {
        const meals = (await draftNow())?.meals ?? [];
        expect(meals).toHaveLength(2);
        expect(meals.find((meal) => meal.mealType === 'cena')?.recipeUid).not.toBeNull();
      });
    });

    it('"Buscar una receta" finds any available recipe, whatever the filters, and saves the draft', async () => {
      await addRecipe(ws, 'Sopa');
      const pozole = await ws.recipes.save(
        (await import('@/test/harness')).draft({
          name: 'Pozole rojo',
          mealTypes: ['comida'],
          difficulty: 'hard',
        }),
      );
      // A copy of somebody else's recipe is one of the user's own.
      const mole = ws.server.publishForeign({ name: 'Mole de olla', mealTypes: ['comida'] });
      await ws.recipeCopies.save(mole);
      show();
      await screen.findByRole('heading', { name: 'Configura tu plan' });
      await user.click(screen.getByRole('checkbox', { name: 'Fácil' }));
      await configure('Un día', ['Cena']);
      await screen.findByRole('heading', { name: 'Revisa tu plan' });

      const search = screen.getByRole('button', { name: `Buscar receta para ${dinnerToday}` });
      await user.click(search);
      const dialog = await screen.findByRole('dialog', { name: 'Elegir receta' });
      expect(within(dialog).getByText(`Para ${dinnerToday}.`)).toBeInTheDocument();
      // The user's recipes (copies included), also of other meal types.
      const options = within(within(dialog).getByRole('list', { name: 'Recetas disponibles' }));
      expect(options.getAllByRole('button').map((button) => button.textContent)).toEqual([
        'Sopa',
        'Mole de olla',
        'Pozole rojo',
      ]);

      await user.type(within(dialog).getByLabelText(/Buscar receta por nombre/), 'pozo');
      expect(within(dialog).getByText('1 receta')).toBeInTheDocument();
      await user.click(within(dialog).getByRole('button', { name: 'Pozole rojo' }));

      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      expect(within(slot(dinnerToday)).getByRole('link', { name: 'Pozole rojo' })).toHaveAttribute(
        'href',
        `/recetas/ver/?id=${pozole.uid}`,
      );
      expect(screen.getByText(`${dinnerToday}: ahora es Pozole rojo`)).toBeInTheDocument();
      await waitFor(() => expect(search).toHaveFocus());
      await waitFor(async () =>
        expect((await draftNow())?.meals).toEqual([
          { date: today, mealType: 'cena', recipeUid: pozole.uid },
        ]),
      );
    });

    it('a slot can be left empty from the search dialog', async () => {
      await addRecipe(ws, 'Sopa');
      show();
      await configure('Un día', ['Cena']);
      await screen.findByRole('heading', { name: 'Revisa tu plan' });

      await user.click(screen.getByRole('button', { name: `Buscar receta para ${dinnerToday}` }));
      await user.click(await screen.findByRole('button', { name: 'Dejar vacío' }));

      expect(await within(slot(dinnerToday)).findByText('Sin receta')).toBeInTheDocument();
      expect(screen.getByText(`${dinnerToday}: quedó vacío`)).toBeInTheDocument();
      await waitFor(async () =>
        expect((await draftNow())?.meals).toEqual([
          { date: today, mealType: 'cena', recipeUid: null },
        ]),
      );
    });

    it('"Generar todo de nuevo" asks before replacing what was chosen by hand', async () => {
      await addRecipe(ws, 'Sopa');
      show();
      await configure('Un día', ['Cena']);
      await screen.findByRole('heading', { name: 'Revisa tu plan' });
      await user.click(screen.getByRole('button', { name: `Buscar receta para ${dinnerToday}` }));
      await user.click(await screen.findByRole('button', { name: 'Dejar vacío' }));
      await within(slot(dinnerToday)).findByText('Sin receta');

      await user.click(screen.getByRole('button', { name: 'Generar todo de nuevo' }));
      const dialog = await screen.findByRole('alertdialog', {
        name: '¿Generar todo el plan de nuevo?',
      });
      await user.click(within(dialog).getByRole('button', { name: 'Generar de nuevo' }));

      expect(await within(slot(dinnerToday)).findByRole('link', { name: 'Sopa' })).toBeVisible();
    });

    it('wide screens: the plan is a table with a header per meal type and per day', async () => {
      vi.stubGlobal(
        'matchMedia',
        (query: string) =>
          ({
            matches: query.includes('min-width'),
            media: query,
            addEventListener: () => undefined,
            removeEventListener: () => undefined,
          }) as unknown as MediaQueryList,
      );
      try {
        await addRecipe(ws, 'Sopa');
        show();
        await configure('Un día', ['Comida', 'Cena']);
        await screen.findByRole('heading', { name: 'Revisa tu plan' });

        const table = screen.getByRole('table', { name: /^Plan del / });
        expect(
          within(table)
            .getAllByRole('columnheader')
            .map((cell) => cell.textContent),
        ).toEqual(['Día', 'Comida', 'Cena']);
        expect(within(table).getByRole('rowheader')).toHaveTextContent(formatDayName(today));
        const cells = within(table).getAllByRole('cell');
        expect(cells).toHaveLength(2);
        expect(within(cells[1] as HTMLElement).getByRole('link', { name: 'Sopa' })).toBeVisible();
        expect(
          within(cells[0] as HTMLElement).getByRole('button', {
            name: `Buscar receta para Comida del ${formatDayName(today)}`,
          }),
        ).toBeInTheDocument();
        // The table scrolls inside its own region, which the keyboard can reach.
        expect(screen.getByRole('region', { name: 'Tabla del plan, desplazable' })).toHaveAttribute(
          'tabindex',
          '0',
        );
      } finally {
        vi.unstubAllGlobals();
      }
    });
  });

  describe('step 3 · meals added and removed', () => {
    const day = formatDayName(today);

    it('"Agregar comida" offers the meal types the day does not have and fills the new one', async () => {
      await addRecipe(ws, 'Sopa');
      await addRecipe(ws, 'Flan', ['postre']);
      show();
      await configure('Un día', ['Cena']);
      await screen.findByRole('heading', { name: 'Revisa tu plan' });

      await user.click(screen.getByRole('button', { name: `Agregar comida al ${day}` }));
      const dialog = await screen.findByRole('dialog', { name: `Agregar comida al ${day}` });
      const options = within(within(dialog).getByRole('list', { name: 'Tipos de comida' }))
        .getAllByRole('button')
        .map((button) => button.textContent);
      expect(options).toContain('Postre');
      expect(options).toContain('Botana');
      expect(options).not.toContain('Cena');
      await user.click(within(dialog).getByRole('button', { name: 'Postre' }));

      const dessert = await screen.findByRole('group', { name: `Postre del ${day}` });
      expect(within(dessert).getByRole('link', { name: 'Flan' })).toBeInTheDocument();
      expect(screen.getByText(`Se agregó Postre del ${day} con Flan`)).toBeInTheDocument();
      await waitFor(() =>
        expect(
          within(dessert).getByRole('button', { name: `Buscar receta para Postre del ${day}` }),
        ).toHaveFocus(),
      );
      // The draft keeps the new slot and the meal type joins the plan.
      await waitFor(async () => {
        const draft = await draftNow();
        expect(draft?.config.mealTypes).toEqual(['cena', 'postre']);
        expect(draft?.meals?.map((meal) => meal.mealType)).toEqual(['cena', 'postre']);
      });
    });

    it('a meal added without recipes of its type stays "Sin receta" and says so', async () => {
      await addRecipe(ws, 'Sopa');
      show();
      await configure('Un día', ['Cena']);
      await screen.findByRole('heading', { name: 'Revisa tu plan' });
      expect(screen.queryByText(/No hay recetas de/)).not.toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: `Agregar comida al ${day}` }));
      const dialog = await screen.findByRole('dialog');
      await user.click(within(dialog).getByRole('button', { name: 'Botana' }));

      const snack = await screen.findByRole('group', { name: `Botana del ${day}` });
      expect(within(snack).getByText('Sin receta')).toBeInTheDocument();
      expect(
        within(snack).getByRole('button', { name: `Buscar receta para Botana del ${day}` }),
      ).toBeEnabled();
      expect(screen.getByText(/No hay recetas de Botana\./)).toBeInTheDocument();

      // Removing it takes the notice away too.
      await user.click(within(snack).getByRole('button', { name: `Quitar botana del ${day}` }));
      await waitFor(() =>
        expect(screen.queryByRole('group', { name: `Botana del ${day}` })).not.toBeInTheDocument(),
      );
      expect(screen.queryByText(/No hay recetas de/)).not.toBeInTheDocument();
    });

    it('"Quitar" removes a slot without asking, and its notice can undo it', async () => {
      await addRecipe(ws, 'Sopa');
      await addRecipe(ws, 'Tacos', ['comida']);
      show();
      await configure('Un día', ['Comida', 'Cena']);
      await screen.findByRole('heading', { name: 'Revisa tu plan' });

      await user.click(screen.getByRole('button', { name: `Quitar comida del ${day}` }));

      await waitFor(() =>
        expect(screen.queryByRole('group', { name: `Comida del ${day}` })).not.toBeInTheDocument(),
      );
      expect(screen.queryByRole('alertdialog', { name: /^¿/ })).not.toBeInTheDocument();
      // Focus does not get lost: it goes to the day's "Agregar comida".
      await waitFor(() =>
        expect(screen.getByRole('button', { name: `Agregar comida al ${day}` })).toHaveFocus(),
      );
      await waitFor(async () => {
        const draft = await draftNow();
        expect(draft?.config.mealTypes).toEqual(['cena']);
        expect(draft?.meals).toHaveLength(1);
      });
      // The last slot of the plan cannot go.
      expect(screen.getByRole('button', { name: `Quitar cena del ${day}` })).toBeDisabled();

      const toast = (await screen.findByText(`Se quitó comida del ${day}`)).closest(
        '[role="alertdialog"]',
      ) as HTMLElement;
      await user.click(within(toast).getByRole('button', { name: 'Deshacer' }));

      const lunch = await screen.findByRole('group', { name: `Comida del ${day}` });
      expect(within(lunch).getByRole('link', { name: 'Tacos' })).toBeInTheDocument();
      await waitFor(async () =>
        expect((await draftNow())?.config.mealTypes).toEqual(['comida', 'cena']),
      );
    });

    it('undoing a removal after other changes keeps those changes', async () => {
      await addRecipe(ws, 'Sopa');
      await addRecipe(ws, 'Tacos', ['comida']);
      await addRecipe(ws, 'Flan', ['postre']);
      show();
      await configure('Un día', ['Comida', 'Cena']);
      await screen.findByRole('heading', { name: 'Revisa tu plan' });

      await user.click(screen.getByRole('button', { name: `Quitar comida del ${day}` }));
      const toast = (await screen.findByText(`Se quitó comida del ${day}`)).closest(
        '[role="alertdialog"]',
      ) as HTMLElement;
      await user.click(screen.getByRole('button', { name: `Agregar comida al ${day}` }));
      await user.click(
        within(await screen.findByRole('dialog')).getByRole('button', { name: 'Postre' }),
      );
      await screen.findByRole('group', { name: `Postre del ${day}` });
      await user.click(within(toast).getByRole('button', { name: 'Deshacer' }));

      await screen.findByRole('group', { name: `Comida del ${day}` });
      expect(screen.getByRole('group', { name: `Postre del ${day}` })).toBeInTheDocument();
      await waitFor(async () =>
        expect((await draftNow())?.config.mealTypes).toEqual(['comida', 'cena', 'postre']),
      );
    });

    it('the review opens again after changing slots, and a draft with them is resumed as left', async () => {
      await addRecipe(ws, 'Sopa');
      await addRecipe(ws, 'Tacos', ['comida']);
      show();
      await configure('Un día', ['Comida', 'Cena']);
      await screen.findByRole('heading', { name: 'Revisa tu plan' });
      await user.click(screen.getByRole('button', { name: `Quitar comida del ${day}` }));
      await waitFor(async () => expect((await draftNow())?.meals).toHaveLength(1));

      await user.click(screen.getByRole('button', { name: 'Cambiar configuración' }));
      await screen.findByRole('heading', { name: 'Configura tu plan' });
      expect(screen.getByRole('checkbox', { name: 'Comida' })).not.toBeChecked();
      await user.click(screen.getByRole('button', { name: 'Volver a la revisión' }));

      await screen.findByRole('heading', { name: 'Revisa tu plan' });
      expect(screen.queryByRole('group', { name: `Comida del ${day}` })).not.toBeInTheDocument();
      expect(await draftNow()).toMatchObject({ mealsFor: { startDate: today, endDate: today } });
    });

    it('a day can get more than one complemento, each with its own name and actions', async () => {
      await addRecipe(ws, 'Sopa');
      await addRecipe(ws, 'Salsa', ['complemento']);
      await addRecipe(ws, 'Arroz', ['complemento']);
      show();
      await configure('Un día', ['Cena', 'Complemento']);
      await screen.findByRole('heading', { name: 'Revisa tu plan' });
      // One complemento a day from the generation: no number while it is the only one.
      const single = slot(`Complemento del ${day}`);
      const first = within(single).getByRole('link').textContent as string;

      await user.click(screen.getByRole('button', { name: `Agregar comida al ${day}` }));
      const dialog = await screen.findByRole('dialog', { name: `Agregar comida al ${day}` });
      // "Complemento" is offered again although the day has one; "Cena" is not.
      const options = within(within(dialog).getByRole('list', { name: 'Tipos de comida' }))
        .getAllByRole('button')
        .map((button) => button.textContent);
      expect(options).toContain('Complemento');
      expect(options).not.toContain('Cena');
      await user.click(within(dialog).getByRole('button', { name: 'Complemento' }));

      const second = await screen.findByRole('group', { name: `Complemento 2 del ${day}` });
      const one = slot(`Complemento 1 del ${day}`);
      expect(within(one).getByRole('link', { name: first })).toBeInTheDocument();
      // The other recipe: it prefers one the plan does not use yet.
      const other = first === 'Salsa' ? 'Arroz' : 'Salsa';
      expect(within(second).getByRole('link', { name: other })).toBeInTheDocument();
      expect(
        screen.getByText(`Se agregó Complemento 2 del ${day} con ${other}`),
      ).toBeInTheDocument();
      await waitFor(() =>
        expect(
          within(second).getByRole('button', {
            name: `Buscar receta para Complemento 2 del ${day}`,
          }),
        ).toHaveFocus(),
      );
      for (const [group, n] of [
        [one, 1],
        [second, 2],
      ] as const) {
        expect(
          within(group).getByRole('button', {
            name: `Generar otra receta para Complemento ${n} del ${day}`,
          }),
        ).toBeInTheDocument();
        expect(
          within(group).getByRole('button', { name: `Quitar complemento ${n} del ${day}` }),
        ).toBeEnabled();
      }
      await waitFor(async () => {
        const draft = await draftNow();
        expect(draft?.config.mealTypes).toEqual(['cena', 'complemento']);
        expect(draft?.meals?.map((meal) => `${meal.mealType}#${meal.seq ?? 0}`)).toEqual([
          'cena#0',
          'complemento#0',
          'complemento#1',
        ]);
      });

      // Removing the first one: the other keeps its seq and its plain name again.
      await user.click(
        within(one).getByRole('button', { name: `Quitar complemento 1 del ${day}` }),
      );
      const left = await screen.findByRole('group', { name: `Complemento del ${day}` });
      expect(within(left).getByRole('link', { name: other })).toBeInTheDocument();
      await waitFor(() =>
        expect(screen.getByRole('button', { name: `Agregar comida al ${day}` })).toHaveFocus(),
      );
      await waitFor(async () =>
        expect(
          (await draftNow())?.meals?.map((meal) => `${meal.mealType}#${meal.seq ?? 0}`),
        ).toEqual(['cena#0', 'complemento#1']),
      );

      // "Deshacer" puts it back in its place.
      const toast = (await screen.findByText(`Se quitó complemento 1 del ${day}`)).closest(
        '[role="alertdialog"]',
      ) as HTMLElement;
      await user.click(within(toast).getByRole('button', { name: 'Deshacer' }));
      const back = await screen.findByRole('group', { name: `Complemento 1 del ${day}` });
      expect(within(back).getByRole('link', { name: first })).toBeInTheDocument();
      expect(
        within(slot(`Complemento 2 del ${day}`)).getByRole('link', { name: other }),
      ).toBeInTheDocument();
      await waitFor(async () =>
        expect(
          (await draftNow())?.meals?.map((meal) => `${meal.mealType}#${meal.seq ?? 0}`),
        ).toEqual(['cena#0', 'complemento#0', 'complemento#1']),
      );
    });

    it('undo of a removed complemento whose place was taken puts it after the others', async () => {
      await addRecipe(ws, 'Sopa');
      await addRecipe(ws, 'Salsa', ['complemento']);
      await addRecipe(ws, 'Arroz', ['complemento']);
      show();
      await configure('Un día', ['Cena', 'Complemento']);
      await screen.findByRole('heading', { name: 'Revisa tu plan' });
      const first = within(slot(`Complemento del ${day}`)).getByRole('link').textContent as string;

      await user.click(screen.getByRole('button', { name: `Quitar complemento del ${day}` }));
      const toast = (await screen.findByText(`Se quitó complemento del ${day}`)).closest(
        '[role="alertdialog"]',
      ) as HTMLElement;
      // A new complemento takes seq 0 meanwhile.
      await user.click(screen.getByRole('button', { name: `Agregar comida al ${day}` }));
      await user.click(
        within(await screen.findByRole('dialog')).getByRole('button', { name: 'Complemento' }),
      );
      await screen.findByRole('group', { name: `Complemento del ${day}` });
      await user.click(within(toast).getByRole('button', { name: 'Deshacer' }));

      const restored = await screen.findByRole('group', { name: `Complemento 2 del ${day}` });
      expect(within(restored).getByRole('link', { name: first })).toBeInTheDocument();
      expect(slot(`Complemento 1 del ${day}`)).toBeInTheDocument();
      await waitFor(async () =>
        expect(
          (await draftNow())?.meals?.map((meal) => `${meal.mealType}#${meal.seq ?? 0}`),
        ).toEqual(['cena#0', 'complemento#0', 'complemento#1']),
      );
    });

    it('wide screens: a missing slot is an "Agregar" cell, apart from "Sin receta"', async () => {
      vi.stubGlobal(
        'matchMedia',
        (query: string) =>
          ({
            matches: query.includes('min-width'),
            media: query,
            addEventListener: () => undefined,
            removeEventListener: () => undefined,
          }) as unknown as MediaQueryList,
      );
      try {
        await addRecipe(ws, 'Sopa');
        await addRecipe(ws, 'Tacos', ['comida']);
        show();
        await configure('Una semana', ['Comida', 'Cena']);
        // One recipe of each: the week repeats them.
        await user.click(await screen.findByRole('button', { name: 'Continuar con repeticiones' }));
        await screen.findByRole('heading', { name: 'Revisa tu plan' });
        const table = screen.getByRole('table', { name: /^Plan del / });
        const tomorrow = formatDayName(addDays(today, 1));
        await user.click(
          within(table).getByRole('button', { name: `Quitar comida del ${tomorrow}` }),
        );

        const add = await within(table).findByRole('button', {
          name: `Agregar espacio: Comida del ${tomorrow}`,
        });
        expect(add).toHaveTextContent('Agregar');
        // Still a table of 7 days by 2 meal types.
        expect(within(table).getAllByRole('row')).toHaveLength(8);
        expect(within(table).getAllByRole('cell')).toHaveLength(14);
        expect(within(table).getAllByRole('rowheader')[1]).toContainElement(
          within(table).getByRole('button', { name: `Agregar comida al ${tomorrow}` }),
        );

        await user.click(add);
        expect(
          await within(table).findByRole('button', {
            name: `Quitar comida del ${tomorrow}`,
          }),
        ).toBeInTheDocument();
      } finally {
        vi.unstubAllGlobals();
      }
    });
  });

  it('wide screens: several complementos of a day share their cell, numbered', async () => {
    vi.stubGlobal(
      'matchMedia',
      (query: string) =>
        ({
          matches: query.includes('min-width'),
          media: query,
          addEventListener: () => undefined,
          removeEventListener: () => undefined,
        }) as unknown as MediaQueryList,
    );
    try {
      const day = formatDayName(today);
      await addRecipe(ws, 'Sopa');
      await addRecipe(ws, 'Salsa', ['complemento']);
      await addRecipe(ws, 'Arroz', ['complemento']);
      show();
      await configure('Un día', ['Cena', 'Complemento']);
      await screen.findByRole('heading', { name: 'Revisa tu plan' });
      const table = screen.getByRole('table', { name: /^Plan del / });

      await user.click(within(table).getByRole('button', { name: `Agregar comida al ${day}` }));
      await user.click(
        within(await screen.findByRole('dialog')).getByRole('button', { name: 'Complemento' }),
      );

      await within(table).findByRole('button', { name: `Quitar complemento 2 del ${day}` });
      // Still one column per meal type: both complementos are in the same cell.
      expect(
        within(table)
          .getAllByRole('columnheader')
          .map((th) => th.textContent),
      ).toEqual(['Día', 'Cena', 'Complemento']);
      const cells = within(table).getAllByRole('cell');
      expect(cells).toHaveLength(2);
      const cell = cells[1] as HTMLElement;
      expect(within(cell).getByText('Complemento 1')).toBeInTheDocument();
      expect(within(cell).getByText('Complemento 2')).toBeInTheDocument();
      expect(
        within(cell).getByRole('button', { name: `Buscar receta para Complemento 1 del ${day}` }),
      ).toBeInTheDocument();
      expect(
        within(cell).getByRole('button', {
          name: `Generar otra receta para Complemento 2 del ${day}`,
        }),
      ).toBeInTheDocument();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  describe('step 4 · accept', () => {
    it('saves the plan through the queue, removes the draft and opens the pantry review', async () => {
      const sopa = await addRecipe(ws, 'Sopa');
      show();
      await configure('Un día', ['Cena']);
      await screen.findByRole('heading', { name: 'Revisa tu plan' });
      const name = screen.getByLabelText('Nombre del plan');
      await user.clear(name);
      await user.type(name, 'Cena de hoy');

      await user.click(screen.getByRole('button', { name: 'Aceptar plan' }));

      await waitFor(() => expect(ui().router.replace).toHaveBeenCalledTimes(1));
      const [plan] = await ws.store.query<LocalPlan>('plans');
      expect(ui().router.replace).toHaveBeenCalledWith(
        `/despensa/revisar/?id=${plan?.uid}&nuevo=1`,
      );
      expect(plan).toMatchObject({
        name: 'Cena de hoy',
        planType: 'day',
        startDate: today,
        endDate: today,
        mealTypes: ['cena'],
        syncState: 'pending',
        meals: [{ date: today, mealType: 'cena', recipeUid: sopa.uid, recipeName: 'Sopa' }],
      });
      expect((await ws.outbox()).filter((op) => op.entity === 'pantry-plan')).toMatchObject([
        { type: 'upsert', uid: plan?.uid },
      ]);
      expect(await draftNow()).toBeNull();
      expect(await screen.findByText('Plan creado')).toBeInTheDocument();
    });

    it('offline: the plan is accepted all the same and the message says it will be sent later', async () => {
      await addRecipe(ws, 'Sopa');
      ui().network = { connected: false, serverReachable: false };
      show();
      await configure('Un día', ['Cena']);
      await screen.findByRole('heading', { name: 'Revisa tu plan' });

      await user.click(screen.getByRole('button', { name: 'Aceptar plan' }));

      expect(
        await screen.findByText('Plan creado en este dispositivo. Se enviará al reconectar.'),
      ).toBeInTheDocument();
      expect(await ws.store.query<LocalPlan>('plans')).toHaveLength(1);
      expect(ws.server.callsTo('PUT', '/pantry-plans/')).toEqual([]);
    });

    it('a recipe deleted during the review: the slot says so and accepting explains what to do', async () => {
      const sopa = await addRecipe(ws, 'Sopa');
      show();
      await configure('Un día', ['Cena']);
      await screen.findByRole('heading', { name: 'Revisa tu plan' });
      await ws.recipes.remove(sopa.uid);
      await addRecipe(ws, 'Tacos');
      expect(
        await within(slot(dinnerToday)).findByText('Ya no está disponible'),
      ).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'Aceptar plan' }));

      const alert = (
        await screen.findByText(
          '1 receta del plan ya no está disponible. Cámbialas o deja esos espacios vacíos.',
        )
      ).closest('[role="alert"]');
      await waitFor(() => expect(alert).toHaveFocus());
      expect(await ws.store.query<LocalPlan>('plans')).toEqual([]);
      expect(await draftNow()).not.toBeNull();
      expect(ui().router.replace).not.toHaveBeenCalled();
    });
  });

  describe('draft', () => {
    const saveDraft = async (recipeUid: string | null) =>
      ws.planDrafts.save({
        step: 'review',
        config: {
          name: 'Cena pendiente',
          nameEdited: true,
          planType: 'day',
          startDate: today,
          endDate: today,
          mealTypes: ['cena'],
          filters: NO_FILTERS,
        },
        meals: [{ date: today, mealType: 'cena', recipeUid }],
      });

    it('is not created by looking at the form, only from the first generation on', async () => {
      await addRecipe(ws, 'Sopa');
      show();
      await screen.findByRole('heading', { name: 'Configura tu plan' });
      await user.click(screen.getByRole('radio', { name: 'Un día' }));
      await user.click(screen.getByRole('checkbox', { name: 'Cena' }));
      expect(await draftNow()).toBeNull();

      await user.click(screen.getByRole('button', { name: 'Generar plan' }));

      await waitFor(async () => expect((await draftNow())?.step).toBe('review'));
    });

    it('coming back offers to continue, and continuing opens the review as it was left', async () => {
      const sopa = await addRecipe(ws, 'Sopa');
      await addRecipe(ws, 'Tacos');
      await saveDraft(sopa.uid);
      show();

      expect(
        await screen.findByRole('heading', { name: 'Tienes un plan sin terminar' }),
      ).toBeInTheDocument();
      expect(screen.getByText(/«Cena pendiente»/)).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Continuar plan' }));

      const heading = await screen.findByRole('heading', { name: 'Revisa tu plan' });
      await waitFor(() => expect(heading).toHaveFocus());
      expect(screen.getByLabelText('Nombre del plan')).toHaveValue('Cena pendiente');
      expect(within(slot(dinnerToday)).getByRole('link', { name: 'Sopa' })).toBeInTheDocument();
    });

    it('discarding it starts a new plan from scratch', async () => {
      const sopa = await addRecipe(ws, 'Sopa');
      await saveDraft(sopa.uid);
      show();

      await user.click(await screen.findByRole('button', { name: 'Descartar y empezar de nuevo' }));

      await screen.findByRole('heading', { name: 'Configura tu plan' });
      expect(screen.getByRole('radio', { name: 'Una semana' })).toBeChecked();
      expect(screen.getByRole('checkbox', { name: 'Cena' })).not.toBeChecked();
      expect(await draftNow()).toBeNull();
    });

    it('"Descartar plan" in the review asks, removes the draft and goes back to Despensa', async () => {
      const sopa = await addRecipe(ws, 'Sopa');
      await saveDraft(sopa.uid);
      show();
      await user.click(await screen.findByRole('button', { name: 'Continuar plan' }));
      await screen.findByRole('heading', { name: 'Revisa tu plan' });

      await user.click(screen.getByRole('button', { name: 'Descartar plan' }));
      const dialog = await screen.findByRole('alertdialog', { name: '¿Descartar este plan?' });
      await user.click(within(dialog).getByRole('button', { name: 'Descartar plan' }));

      await waitFor(() => expect(ui().router.replace).toHaveBeenCalledWith('/despensa/'));
      expect(await draftNow()).toBeNull();
    });
  });
});
