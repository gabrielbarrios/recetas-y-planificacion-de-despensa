import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Trash2 } from 'lucide-react';
import { describe, expect, it, vi } from 'vitest';
import { Button, IconButton } from './button';

describe('Button', () => {
  it('is a button named by its text and calls onPress on click', async () => {
    const onPress = vi.fn();
    render(<Button onPress={onPress}>Guardar receta</Button>);

    await userEvent.click(screen.getByRole('button', { name: 'Guardar receta' }));

    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('can be reached with Tab and activated with Enter and Space', async () => {
    const user = userEvent.setup();
    const onPress = vi.fn();
    render(<Button onPress={onPress}>Guardar receta</Button>);

    await user.tab();
    expect(screen.getByRole('button', { name: 'Guardar receta' })).toHaveFocus();
    await user.keyboard('{Enter}');
    await user.keyboard(' ');

    expect(onPress).toHaveBeenCalledTimes(2);
  });

  it('submits its form when type is submit', async () => {
    const onSubmit = vi.fn((event: React.FormEvent) => event.preventDefault());
    render(
      <form onSubmit={onSubmit}>
        <Button type="submit">Iniciar sesión</Button>
      </form>,
    );

    await userEvent.click(screen.getByRole('button', { name: 'Iniciar sesión' }));

    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it('while loading: shows the progress label, stays focusable and ignores presses', async () => {
    const user = userEvent.setup();
    const onPress = vi.fn();
    render(
      <Button isLoading loadingLabel="Guardando…" onPress={onPress}>
        Guardar receta
      </Button>,
    );

    const button = screen.getByRole('button', { name: 'Guardando…' });
    expect(button).toHaveAttribute('aria-disabled', 'true');
    expect(button).not.toBeDisabled(); // still in the tab order, unlike a disabled button

    await user.tab();
    expect(button).toHaveFocus();
    await user.keyboard('{Enter}');
    await user.click(button);

    expect(onPress).not.toHaveBeenCalled();
  });

  it('does not submit a form again while loading', async () => {
    const onSubmit = vi.fn((event: React.FormEvent) => event.preventDefault());
    render(
      <form onSubmit={onSubmit}>
        <Button type="submit" isLoading loadingLabel="Entrando…">
          Iniciar sesión
        </Button>
      </form>,
    );

    await userEvent.click(screen.getByRole('button', { name: 'Entrando…' }));

    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('when disabled: is skipped by Tab and ignores presses', async () => {
    const user = userEvent.setup();
    const onPress = vi.fn();
    render(
      <Button isDisabled onPress={onPress}>
        Guardar receta
      </Button>,
    );

    const button = screen.getByRole('button', { name: 'Guardar receta' });
    expect(button).toBeDisabled();
    await user.tab();
    expect(button).not.toHaveFocus();
    await user.click(button);

    expect(onPress).not.toHaveBeenCalled();
  });

  it('keeps a decorative icon out of the accessible name', () => {
    render(<Button icon={<Trash2 aria-hidden="true" data-testid="icon" />}>Eliminar plan</Button>);
    expect(screen.getByRole('button', { name: 'Eliminar plan' })).toContainElement(
      screen.getByTestId('icon'),
    );
  });
});

describe('IconButton', () => {
  it('takes its accessible name from the label, since it has no visible text', async () => {
    const onPress = vi.fn();
    render(
      <IconButton label="Eliminar paso 3" icon={<Trash2 aria-hidden="true" />} onPress={onPress} />,
    );

    await userEvent.click(screen.getByRole('button', { name: 'Eliminar paso 3' }));

    expect(onPress).toHaveBeenCalledTimes(1);
  });
});
