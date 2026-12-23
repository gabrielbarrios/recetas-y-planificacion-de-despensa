import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastRegion } from '@/components/ui';
import type * as HooksModule from '@/data/hooks/index';
import { draft, line, type TestWorkspace } from '@/test/harness';
import { addRecipeWith, listItems, lunchAndDinner, readItems } from '@/test/shopping';
import { createUiState, openUiWorkspace, workspaceOf } from '@/test/ui-workspace';
import { PlanDetailScreen } from '../plans/plan-detail-screen';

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

describe('Compras tab of a plan', () => {
  let ws: TestWorkspace;
  let user: ReturnType<typeof userEvent.setup>;

  const tree = () => (
    <>
      <PlanDetailScreen />
      <ToastRegion />
    </>
  );
  const open = (uid: string, tab: 'plan' | 'compras' = 'compras') => {
    ui().search = new URLSearchParams(tab === 'compras' ? { id: uid, tab } : { id: uid });
    return render(tree());
  };
  /** Atole for lunch and licuado for dinner: three products, two of the market. */
  const milkPlan = async () => {
    const atole = await addRecipeWith(ws, 'Atole', [
      ['Leche', '1', 'Taza'],
      ['Canela', '1', 'Rama', 'Mercado'],
      ['Limón', '3', 'Pieza', 'Mercado'],
    ]);
    const licuado = await addRecipeWith(ws, 'Licuado', [['Leche', '500', 'Mililitro']]);
    const plan = await ws.plans.accept(lunchAndDinner(atole.uid, licuado.uid));
    await ws.engine.runCycle();
    return { plan, atole, licuado };
  };
  const box = (name: string) => screen.findByRole('checkbox', { name });
  const marks = async () => (await ws.outbox()).filter((op) => op.entity === 'shopping-list-item');

  beforeEach(async () => {
    state.current = createUiState();
    ws = await openUiWorkspace(ui());
    user = userEvent.setup();
  });

  afterEach(async () => {
    await ws.store.destroy();
  });

  describe('tabs', () => {
    it('the tab of the URL is the one open, and changing tab changes the URL', async () => {
      const { plan } = await milkPlan();
      const view = open(plan.uid, 'plan');

      const tabs = await screen.findByRole('tablist', { name: 'Secciones del plan' });
      expect(screen.getByRole('heading', { level: 2, name: 'Recetas del plan' })).toBeVisible();
      await user.click(within(tabs).getByRole('tab', { name: 'Compras' }));
      expect(ui().router.push).toHaveBeenCalledWith(`/despensa/plan/?id=${plan.uid}&tab=compras`);

      // The router answers with the new URL.
      ui().search = new URLSearchParams({ id: plan.uid, tab: 'compras' });
      view.rerender(tree());
      await box('740 ml de leche');
      expect(screen.getByRole('heading', { level: 2, name: 'Lista de compras' })).toBeVisible();
      expect(screen.getByRole('tab', { name: 'Compras' })).toHaveAttribute('aria-selected', 'true');
      expect(screen.getByRole('tabpanel', { name: 'Compras' })).toBeVisible();
      expect(screen.queryByRole('heading', { name: 'Recetas del plan' })).not.toBeInTheDocument();

      await user.click(screen.getByRole('tab', { name: 'Plan' }));
      expect(ui().router.push).toHaveBeenLastCalledWith(`/despensa/plan/?id=${plan.uid}`);
    });
  });

  describe('the list', () => {
    it('shows a section per store with "Sin asignar" last and a checkbox per product', async () => {
      const { plan } = await milkPlan();
      open(plan.uid);

      await box('1 rama de canela');
      const headings = screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent);
      expect(headings).toEqual(['Mercado', 'Sin asignar']);
      const market = screen.getByRole('list', { name: 'Mercado' });
      expect(
        within(market)
          .getAllByRole('checkbox')
          .map(
            (item) =>
              document.getElementById(item.getAttribute('aria-labelledby') ?? '')?.textContent,
          ),
      ).toEqual(['1 rama de canela', '3 piezas de limón']);
      expect(
        within(screen.getByRole('list', { name: 'Sin asignar' })).getByRole('checkbox', {
          name: '740 ml de leche',
        }),
      ).not.toBeChecked();
      expect(
        screen.getByText('Ingredientes sin tienda. Puedes asignarla desde la receta.'),
      ).toBeInTheDocument();
      expect(screen.getByText('0 de 3 comprados')).toBeInTheDocument();
      expect(
        within(screen.getByRole('region', { name: 'Mercado' })).getByText('0 de 2'),
      ).toBeVisible();
    });

    it('marking a product saves it on the device, queues it and announces the progress', async () => {
      const { plan } = await milkPlan();
      open(plan.uid);

      const cinnamon = await box('1 rama de canela');
      await user.click(cinnamon);

      await waitFor(() => expect(cinnamon).toBeChecked());
      expect(document.querySelector('[data-shopping-progress]')).toHaveTextContent(
        '1 de 3 comprados',
      );
      const announced = screen
        .getAllByRole('status')
        .filter((node) => node.textContent === '1 de 3 comprados');
      expect(announced).toHaveLength(1);
      expect(
        within(screen.getByRole('region', { name: 'Mercado' })).getByText('1 de 2'),
      ).toBeVisible();
      // Focus stays on the checkbox.
      expect(cinnamon).toHaveFocus();
      expect(readItems((await listItems(ws, plan.uid)).filter((item) => item.checked))).toEqual([
        '1 rama de canela',
      ]);
      expect(await marks()).toMatchObject([{ type: 'upsert', payload: { checked: true } }]);

      await user.click(cinnamon);
      await waitFor(() => expect(cinnamon).not.toBeChecked());
      expect(document.querySelector('[data-shopping-progress]')).toHaveTextContent(
        '0 de 3 comprados',
      );
      // Two marks of one product waiting to go are one.
      expect(await marks()).toMatchObject([{ payload: { checked: false } }]);
    });

    it('works with the keyboard: Space marks the focused product', async () => {
      const { plan } = await milkPlan();
      open(plan.uid);

      const milk = await box('740 ml de leche');
      milk.focus();
      await user.keyboard(' ');

      await waitFor(() => expect(milk).toBeChecked());
    });

    it('marks made while offline reach the server on the next cycle', async () => {
      const { plan } = await milkPlan();
      ws.server.calls.length = 0;
      open(plan.uid);

      await user.click(await box('3 piezas de limón'));
      await waitFor(async () => expect(await marks()).toHaveLength(1));
      await ws.engine.runCycle();

      expect(await marks()).toEqual([]);
      expect(
        ws.server.calls.filter((call) => call.method === 'PATCH').map((call) => call.body),
      ).toMatchObject([{ data: { checked: true } }]);
      expect(await box('3 piezas de limón')).toBeChecked();
    });

    it('"Ver origen" lists the meals and recipes a product comes from, linked', async () => {
      const { plan, atole, licuado } = await milkPlan();
      open(plan.uid);

      const toggle = await screen.findByRole('button', { name: 'Ver origen de 740 ml de leche' });
      expect(toggle).toHaveAttribute('aria-expanded', 'false');
      expect(screen.queryByRole('list', { name: 'Origen de 740 ml de leche' })).toBeNull();
      await user.click(toggle);

      expect(toggle).toHaveAttribute('aria-expanded', 'true');
      const origin = screen.getByRole('list', { name: 'Origen de 740 ml de leche' });
      expect(within(origin).getByRole('link', { name: 'Atole' })).toHaveAttribute(
        'href',
        `/recetas/ver/?id=${atole.uid}`,
      );
      expect(within(origin).getByRole('link', { name: 'Licuado' })).toHaveAttribute(
        'href',
        `/recetas/ver/?id=${licuado.uid}`,
      );
      const lines = within(origin)
        .getAllByRole('listitem')
        .map((item) => item.textContent);
      expect(lines[0]).toMatch(/^AtoleComida del lunes 7 de diciembre · 1 taza$/i);
      expect(lines[1]).toMatch(/^LicuadoCena del lunes 7 de diciembre · 500 (ml|mililitros)$/i);

      await user.click(toggle);
      expect(toggle).toHaveAttribute('aria-expanded', 'false');
    });

    it('says so when everything is bought', async () => {
      const { plan } = await milkPlan();
      for (const item of await listItems(ws, plan.uid)) {
        if (!readItems([item])[0]?.includes('leche')) {
          await ws.shoppingLists.setChecked(item.uid, true);
        }
      }
      open(plan.uid);

      await user.click(await box('740 ml de leche'));

      expect(await screen.findByText('¡Todo comprado!')).toBeVisible();
      expect(document.querySelector('[data-shopping-progress]')).toHaveTextContent(
        '3 de 3 comprados',
      );
      expect(screen.getAllByRole('status').map((node) => node.textContent)).toContain(
        '3 de 3 comprados. Lista completa',
      );
      expect(
        within(screen.getByRole('region', { name: 'Mercado' })).getByText('Completo'),
      ).toBeVisible();
    });

    it('"Ocultar comprados" takes bought products away and moves focus to the next one', async () => {
      const { plan } = await milkPlan();
      open(plan.uid);

      await user.click(await box('Ocultar comprados'));
      await user.click(await box('1 rama de canela'));

      await waitFor(() =>
        expect(screen.queryByRole('checkbox', { name: '1 rama de canela' })).toBeNull(),
      );
      await waitFor(async () => expect(await box('3 piezas de limón')).toHaveFocus());

      await user.click(await box('Ocultar comprados'));
      expect(await box('1 rama de canela')).toBeChecked();
    });

    it('a plan without recipes has nothing to buy', async () => {
      const plan = await ws.plans.accept(lunchAndDinner(null, null));
      open(plan.uid);

      expect(await screen.findByText('Este plan no tiene ingredientes que comprar.')).toBeVisible();
      expect(screen.queryByRole('checkbox')).toBeNull();
      expect(screen.queryByRole('button', { name: 'Descargar PDF' })).toBeNull();
    });

    it('a plan whose list is not on the device offers to generate it', async () => {
      const { plan } = await milkPlan();
      await ws.store.transaction(['shoppingLists', 'shoppingListItems', 'outbox'], (tx) =>
        ws.shoppingLists.removeForPlanWithin(tx, plan.uid),
      );
      open(plan.uid);

      expect(
        await screen.findByText('Este plan todavía no tiene lista de compras en este dispositivo.'),
      ).toBeVisible();
      await user.click(screen.getByRole('button', { name: 'Generar lista' }));

      expect(await box('740 ml de leche')).toBeInTheDocument();
      expect(await screen.findByText('Lista de compras generada')).toBeInTheDocument();
    });
  });

  describe('"Actualizar lista"', () => {
    it('is offered only after a recipe of the plan changed, and keeps what was bought', async () => {
      const { plan, licuado } = await milkPlan();
      open(plan.uid);

      await user.click(await box('1 rama de canela'));
      await waitFor(async () => expect(await box('1 rama de canela')).toBeChecked());
      expect(screen.queryByRole('button', { name: 'Actualizar lista' })).toBeNull();

      await ws.recipes.save(
        draft({
          name: 'Licuado',
          mealTypes: ['comida', 'cena'],
          ingredients: [line('Leche', '1', 'Litro')],
        }),
        { uid: licuado.uid },
      );

      const update = await screen.findByRole('button', { name: 'Actualizar lista' });
      expect(screen.getByText('Las recetas de este plan cambiaron')).toBeVisible();
      // Not regenerated on its own.
      expect(screen.getByRole('checkbox', { name: '740 ml de leche' })).toBeInTheDocument();
      await user.click(update);

      expect(await box('1.24 l de leche')).not.toBeChecked();
      expect(await box('1 rama de canela')).toBeChecked();
      await waitFor(() =>
        expect(screen.queryByRole('button', { name: 'Actualizar lista' })).toBeNull(),
      );
      expect(await screen.findByText('Lista actualizada')).toBeInTheDocument();
    });
  });

  describe('PDF and print', () => {
    it('"Descargar PDF" hands the browser a PDF named after the plan', async () => {
      const { plan } = await milkPlan();
      const blobs: Blob[] = [];
      Object.assign(URL, {
        createObjectURL: vi.fn((blob: Blob) => {
          blobs.push(blob);
          return 'blob:lista';
        }),
        revokeObjectURL: vi.fn(),
      });
      const downloads: { name: string; href: string }[] = [];
      vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function click(
        this: HTMLAnchorElement,
      ) {
        downloads.push({ name: this.download, href: this.href });
      });
      open(plan.uid);

      await user.click(await screen.findByRole('button', { name: 'Descargar PDF' }));

      await waitFor(() => expect(downloads).toHaveLength(1), { timeout: 5000 });
      expect(downloads[0]).toEqual({
        name: 'lista-de-compras-lunes-en-casa.pdf',
        href: 'blob:lista',
      });
      expect(blobs[0]?.type).toBe('application/pdf');
      expect(blobs[0]?.size).toBeGreaterThan(500);
      // The button is back, ready for another download.
      expect(await screen.findByRole('button', { name: 'Descargar PDF' })).toBeEnabled();
    });

    it('"Imprimir" opens the print dialog of the browser', async () => {
      const { plan } = await milkPlan();
      const print = vi.fn();
      vi.stubGlobal('print', print);
      open(plan.uid);

      await user.click(await screen.findByRole('button', { name: 'Imprimir' }));

      expect(print).toHaveBeenCalledTimes(1);
      vi.unstubAllGlobals();
    });

    it('the print view has the plan, its dates and every product with an empty box, bought or not', async () => {
      const { plan } = await milkPlan();
      const [first] = await listItems(ws, plan.uid);
      await ws.shoppingLists.setChecked(first?.uid ?? '', true);
      open(plan.uid);
      await box('1 rama de canela');

      const sheet = document.querySelector<HTMLElement>('[data-shopping-print]');
      expect(sheet).not.toBeNull();
      // Out of the screen and of the accessibility tree; the print styles show it.
      expect(sheet).toHaveAttribute('hidden');
      const text = sheet?.textContent ?? '';
      expect(text).toContain('Lunes en casa');
      expect(text).toContain('Lista de compras · Dic 7, 2026');
      expect(
        [...(sheet?.querySelectorAll('.shopping-print__store') ?? [])].map((n) => n.textContent),
      ).toEqual(['Mercado', 'Sin asignar']);
      const items = [...(sheet?.querySelectorAll('.shopping-print__item') ?? [])];
      expect(items.map((item) => item.textContent)).toEqual([
        '1 rama de canelaPara: Atole',
        '3 piezas de limónPara: Atole',
        '740 ml de lechePara: Atole, Licuado',
      ]);
      for (const item of items) {
        expect(item.querySelector('.shopping-print__box')).toBeEmptyDOMElement();
      }
      expect(sheet?.querySelector('input, a, button')).toBeNull();
      // The screen version stays out of the paper.
      expect(screen.getByRole('tablist')).toHaveAttribute('data-print-hidden');
    });
  });

  describe('after reviewing the pantry', () => {
    /** The milk plan with limes at home and 50 g of pepper added by hand. */
    const reviewed = async () => {
      const { plan } = await milkPlan();
      const limes = (await listItems(ws, plan.uid)).find((item) => item.ingredientName === 'Limón');
      await ws.shoppingLists.setExcluded(plan.uid, limes?.uid ?? '', true);
      await ws.shoppingLists.addManual(plan.uid, {
        ingredient: { name: 'Pimienta' },
        quantity: { num: 50, den: 1 },
        unit: { name: 'Gramo' },
        store: null,
      });
      return plan;
    };

    it('what is at home is not listed nor counted, and "Revisar despensa" brings it back', async () => {
      const plan = await reviewed();
      open(plan.uid);

      await box('740 ml de leche');
      expect(screen.queryByRole('checkbox', { name: '3 piezas de limón' })).not.toBeInTheDocument();
      expect(screen.getByText('0 de 3 comprados')).toBeInTheDocument();
      expect(
        screen.getByText(/^1 producto que ya tienes no aparece en la lista\./),
      ).toBeInTheDocument();
      expect(screen.getByRole('link', { name: 'Revisar despensa' })).toHaveAttribute(
        'href',
        `/despensa/revisar/?id=${plan.uid}`,
      );
      // Nor printed.
      const sheet = document.querySelector<HTMLElement>('[data-shopping-print]');
      expect(sheet?.textContent).not.toContain('limón');
      expect(sheet?.textContent).toContain('50 g de pimienta negra');
    });

    it('a product added by hand is marked like the others and says the user added it', async () => {
      const plan = await reviewed();
      open(plan.uid);

      const pepper = await box('50 g de pimienta negra');
      const row = pepper.closest('li') as HTMLElement;
      expect(within(row).getByText('Agregado por ti')).toBeInTheDocument();
      expect(within(row).queryByRole('button', { name: /^Ver origen/ })).not.toBeInTheDocument();

      await user.click(pepper);

      await waitFor(() => expect(pepper).toBeChecked());
      expect(await screen.findByText('1 de 3 comprados', { selector: 'p' })).toBeInTheDocument();
      expect((await marks()).map((op) => op.entity)).toEqual(['shopping-list-item']);
    });

    it('neither what was added by hand nor what is at home makes the list look out of date', async () => {
      const plan = await reviewed();
      open(plan.uid);
      await box('740 ml de leche');

      expect(screen.queryByText('Las recetas de este plan cambiaron')).not.toBeInTheDocument();
    });

    it('with everything at home there is nothing to buy, and the review is one step away', async () => {
      const { plan } = await milkPlan();
      for (const item of await listItems(ws, plan.uid)) {
        await ws.shoppingLists.setExcluded(plan.uid, item.uid, true);
      }
      open(plan.uid);

      expect(
        await screen.findByText('Ya tienes todo lo de esta lista: no hay nada que comprar.'),
      ).toBeInTheDocument();
      expect(screen.getByRole('link', { name: 'Revisar despensa' })).toBeInTheDocument();
    });
  });
});
