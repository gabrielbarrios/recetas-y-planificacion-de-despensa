import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { StepList, type StepItem } from './step-list';
import { ToastRegion } from './toast';

let counter = 0;

function Harness({ initial, minSteps }: { initial: string[]; minSteps?: number }) {
  const [steps, setSteps] = useState<StepItem[]>(() =>
    initial.map((text, index) => ({ id: `step-${index}`, text })),
  );
  return (
    <>
      <StepList
        steps={steps}
        onChange={setSteps}
        createId={() => `new-${(counter += 1)}`}
        idPrefix="paso"
        minSteps={minSteps}
      />
      <ToastRegion />
    </>
  );
}

const texts = () =>
  screen.getAllByRole('textbox').map((element) => (element as HTMLTextAreaElement).value);

describe('StepList', () => {
  it('is an ordered list with a labelled text and named buttons per step', () => {
    render(<Harness initial={['Picar', 'Freír']} />);

    const items = within(screen.getByRole('list')).getAllByRole('listitem');
    expect(items).toHaveLength(2);
    expect(screen.getByLabelText('Descripción del paso 2')).toHaveValue('Freír');
    expect(screen.getByRole('button', { name: 'Subir paso 2' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Bajar paso 1' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Eliminar paso 1' })).toBeInTheDocument();
  });

  it('moves a step down, keeps focus on the button used and announces it', async () => {
    const user = userEvent.setup();
    render(<Harness initial={['Picar', 'Freír', 'Servir']} />);

    await user.click(screen.getByRole('button', { name: 'Bajar paso 1' }));

    expect(texts()).toEqual(['Freír', 'Picar', 'Servir']);
    // The step is now number 2 and its "down" button still has the focus.
    await waitFor(() => expect(screen.getByRole('button', { name: 'Bajar paso 2' })).toHaveFocus());
    expect(screen.getByText('Paso 1 movido a la posición 2 de 3')).toBeInTheDocument();
  });

  it('moves with the keyboard only, several times in a row', async () => {
    const user = userEvent.setup();
    render(<Harness initial={['Picar', 'Freír', 'Servir']} />);

    screen.getByRole('button', { name: 'Subir paso 3' }).focus();
    await user.keyboard('{Enter}');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Subir paso 2' })).toHaveFocus());
    await user.keyboard(' ');

    expect(texts()).toEqual(['Servir', 'Picar', 'Freír']);
    expect(screen.getByText('Paso 2 movido a la posición 1 de 3')).toBeInTheDocument();
    // At the top the button stays focusable, only unavailable.
    const up = screen.getByRole('button', { name: 'Subir paso 1' });
    await waitFor(() => expect(up).toHaveFocus());
    expect(up).toHaveAttribute('aria-disabled', 'true');
    await user.keyboard('{Enter}');
    expect(texts()).toEqual(['Servir', 'Picar', 'Freír']);
  });

  it('adds a step and moves focus to its text', async () => {
    const user = userEvent.setup();
    render(<Harness initial={['Picar']} />);

    await user.click(screen.getByRole('button', { name: 'Agregar paso' }));

    await waitFor(() => expect(screen.getByLabelText('Descripción del paso 2')).toHaveFocus());
    await user.keyboard('Freír');
    expect(texts()).toEqual(['Picar', 'Freír']);
  });

  it('deletes without asking, moves focus to the next step and can be undone', async () => {
    const user = userEvent.setup();
    render(<Harness initial={['Picar', 'Freír', 'Servir']} />);

    await user.click(screen.getByRole('button', { name: 'Eliminar paso 2' }));

    expect(texts()).toEqual(['Picar', 'Servir']);
    await waitFor(() => expect(screen.getByLabelText('Descripción del paso 2')).toHaveFocus());
    expect(await screen.findByText('Paso eliminado')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Deshacer' }));
    expect(texts()).toEqual(['Picar', 'Freír', 'Servir']);
  });

  it('does not delete the only step a recipe needs', async () => {
    const user = userEvent.setup();
    render(<Harness initial={['Picar']} />);

    const remove = screen.getByRole('button', { name: 'Eliminar paso 1' });
    expect(remove).toHaveAttribute('aria-disabled', 'true');
    await user.click(remove);

    expect(texts()).toEqual(['Picar']);
  });

  it('with no minimum, deleting the last step leaves the empty state with focus on "add"', async () => {
    const user = userEvent.setup();
    render(<Harness initial={['Picar']} minSteps={0} />);

    await user.click(screen.getByRole('button', { name: 'Eliminar paso 1' }));

    expect(screen.getByText('Aún no hay pasos.')).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Agregar primer paso' })).toHaveFocus(),
    );
  });

  it('shows the error of a step on its text', () => {
    render(
      <StepList
        steps={[{ id: 'a', text: '' }]}
        onChange={() => undefined}
        createId={() => 'x'}
        idPrefix="paso"
        errors={['Describe este paso o elimínalo.']}
      />,
    );

    const text = screen.getByLabelText('Descripción del paso 1');
    expect(text).toBeInvalid();
    expect(text).toHaveAttribute('id', 'paso-0');
    expect(screen.getByText('Describe este paso o elimínalo.')).toBeInTheDocument();
  });
});
