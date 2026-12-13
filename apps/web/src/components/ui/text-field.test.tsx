import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { TextField } from './text-field';

/** Text of the elements referenced by aria-describedby, as assistive tech reads it. */
function describedBy(element: HTMLElement): string {
  const ids = (element.getAttribute('aria-describedby') ?? '').split(' ').filter(Boolean);
  return ids.map((id) => document.getElementById(id)?.textContent ?? '').join(' ');
}

describe('TextField', () => {
  it('associates the visible label with the input and marks it required by default', () => {
    render(<TextField label="Correo" type="email" id="correo" />);

    const input = screen.getByLabelText('Correo');
    expect(input).toHaveAttribute('id', 'correo');
    expect(input).toHaveAttribute('type', 'email');
    expect(input).toBeRequired();
    expect(input).not.toBeInvalid();
  });

  it('says "(opcional)" in the label of optional fields and does not require them', () => {
    render(<TextField label="Descripción" isOptional />);

    const input = screen.getByRole('textbox', { name: /Descripción/ });
    expect(screen.getByText('(opcional)')).toBeInTheDocument();
    expect(input).not.toBeRequired();
  });

  it('ties the help text to the input', () => {
    render(<TextField label="Contraseña" description="Al menos 8 caracteres." />);
    expect(describedBy(screen.getByLabelText('Contraseña'))).toContain('Al menos 8 caracteres.');
  });

  it('shows the error in place of the help text, tied to the input and flagged as invalid', () => {
    const { rerender } = render(<TextField label="Correo" description="Te escribiremos aquí." />);
    const input = screen.getByLabelText('Correo');

    rerender(
      <TextField
        label="Correo"
        description="Te escribiremos aquí."
        errorMessage="Escribe un correo válido."
      />,
    );

    expect(input).toBeInvalid(); // aria-invalid="true"
    expect(describedBy(input)).toContain('Escribe un correo válido.');
    expect(screen.queryByText('Te escribiremos aquí.')).not.toBeInTheDocument();

    rerender(<TextField label="Correo" description="Te escribiremos aquí." />);
    expect(input).not.toBeInvalid();
    expect(screen.queryByText('Escribe un correo válido.')).not.toBeInTheDocument();
  });

  it('keeps what the user typed when an error appears', async () => {
    function Example() {
      const [error, setError] = useState<string | undefined>();
      return (
        <TextField
          label="Correo"
          errorMessage={error}
          onBlur={(event) =>
            setError(event.target.value.includes('@') ? undefined : 'Escribe un correo válido.')
          }
        />
      );
    }
    const user = userEvent.setup();
    render(<Example />);

    await user.type(screen.getByLabelText('Correo'), 'ana.example.mx');
    await user.tab();

    expect(screen.getByLabelText('Correo')).toHaveValue('ana.example.mx');
    expect(screen.getByLabelText('Correo')).toBeInvalid();
  });

  it('forwards native change and blur events (React Hook Form compatibility)', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const onBlur = vi.fn();
    render(<TextField label="Usuario" name="username" onChange={onChange} onBlur={onBlur} />);

    await user.type(screen.getByLabelText('Usuario'), 'ana');
    await user.tab();

    expect(onChange).toHaveBeenCalledTimes(3);
    expect(onChange.mock.lastCall?.[0].target).toMatchObject({ name: 'username', value: 'ana' });
    expect(onBlur).toHaveBeenCalledTimes(1);
  });

  it('passes autocomplete through so password managers work', () => {
    render(<TextField label="Contraseña" type="password" autoComplete="current-password" />);
    expect(screen.getByLabelText('Contraseña')).toHaveAttribute('autocomplete', 'current-password');
  });

  describe('password reveal', () => {
    it('hides the password by default and toggles it with the button', async () => {
      const user = userEvent.setup();
      render(<TextField label="Contraseña" type="password" />);
      const input = screen.getByLabelText('Contraseña');
      const toggle = screen.getByRole('button', { name: 'Mostrar contraseña' });

      expect(input).toHaveAttribute('type', 'password');
      expect(toggle).toHaveAttribute('aria-pressed', 'false');

      await user.type(input, 'secreto123');
      await user.click(toggle);
      expect(input).toHaveAttribute('type', 'text');
      expect(toggle).toHaveAttribute('aria-pressed', 'true');
      expect(input).toHaveValue('secreto123');

      await user.click(toggle);
      expect(input).toHaveAttribute('type', 'password');
    });

    it('is operable with the keyboard, right after the input in tab order', async () => {
      const user = userEvent.setup();
      render(<TextField label="Contraseña" type="password" />);

      await user.tab();
      expect(screen.getByLabelText('Contraseña')).toHaveFocus();
      await user.tab();
      const toggle = screen.getByRole('button', { name: 'Mostrar contraseña' });
      expect(toggle).toHaveFocus();
      await user.keyboard(' ');

      expect(screen.getByLabelText('Contraseña')).toHaveAttribute('type', 'text');
    });

    it('allows pasting into the field', async () => {
      const user = userEvent.setup();
      render(<TextField label="Contraseña" type="password" />);
      const input = screen.getByLabelText('Contraseña');

      await user.click(input);
      await user.paste('pegada-desde-el-gestor');

      expect(input).toHaveValue('pegada-desde-el-gestor');
    });

    it('has no reveal button on other field types', () => {
      render(<TextField label="Correo" type="email" />);
      expect(screen.queryByRole('button')).not.toBeInTheDocument();
    });
  });

  it('disables the input and marks a busy remote validation', () => {
    const { rerender } = render(<TextField label="Correo" isDisabled />);
    expect(screen.getByLabelText('Correo')).toBeDisabled();

    rerender(<TextField label="Correo" isBusy />);
    expect(screen.getByLabelText('Correo')).toHaveAttribute('aria-busy', 'true');
  });
});
