import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { QuantityField, applyFractionShortcut, quantityError } from './quantity-field';

function Harness({ onBlur, initial = '' }: { onBlur?: () => void; initial?: string }) {
  const [value, setValue] = useState(initial);
  const [touched, setTouched] = useState(false);
  return (
    <>
      <QuantityField
        value={value}
        onChange={setValue}
        onBlur={() => {
          setTouched(true);
          onBlur?.();
        }}
        errorMessage={touched ? (quantityError(value) ?? undefined) : undefined}
      />
      <button type="button">Siguiente</button>
    </>
  );
}

describe('QuantityField', () => {
  it('uses the text keyboard so "/", space and comma can be typed', () => {
    render(<Harness />);

    const input = screen.getByLabelText('Cantidad');
    expect(input).toHaveAttribute('inputmode', 'text');
    expect(input).toHaveAttribute('type', 'text');
    expect(input).toHaveAttribute('autocomplete', 'off');
  });

  it('accepts fractions, mixed numbers and decimals with comma', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const input = screen.getByLabelText('Cantidad');

    for (const text of ['1/2', '1 1/4', '1,5', '2']) {
      await user.clear(input);
      await user.type(input, text);
      await user.tab();
      await user.tab();
      expect(input).toHaveValue(text);
      expect(input).not.toBeInvalid();
    }
  });

  it('validates on leaving the field, not on each key', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const input = screen.getByLabelText('Cantidad');

    await user.type(input, '1/');
    expect(input).not.toBeInvalid();
    await user.click(screen.getByRole('button', { name: 'Siguiente' }));

    expect(input).toBeInvalid();
    expect(screen.getByText('Escribe una cantidad como 2, 1/2, 1.5 o 1 1/4.')).toBeInTheDocument();
  });

  it('explains zero and a zero denominator', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const input = screen.getByLabelText('Cantidad');

    await user.type(input, '0');
    await user.click(screen.getByRole('button', { name: 'Siguiente' }));
    expect(screen.getByText('La cantidad debe ser mayor que cero.')).toBeInTheDocument();

    await user.clear(input);
    await user.type(input, '1/0');
    await user.click(screen.getByRole('button', { name: 'Siguiente' }));
    expect(screen.getByText('El denominador no puede ser cero.')).toBeInTheDocument();
  });

  it('tidies the spaces on leaving and keeps what was typed', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const input = screen.getByLabelText('Cantidad');

    await user.type(input, ' 1   1/2 ');
    await user.click(screen.getByRole('button', { name: 'Siguiente' }));

    expect(input).toHaveValue('1 1/2');
  });

  it('offers named fraction shortcuts while focused and adds them to the whole part', async () => {
    const user = userEvent.setup();
    const onBlur = vi.fn();
    render(<Harness onBlur={onBlur} />);
    const input = screen.getByLabelText('Cantidad');

    expect(screen.queryByRole('group', { name: 'Fracciones frecuentes' })).not.toBeInTheDocument();
    await user.type(input, '1');
    await user.click(screen.getByRole('button', { name: 'Un medio' }));

    expect(input).toHaveValue('1 1/2');
    expect(input).toHaveFocus();
    // Using a shortcut is not leaving the field.
    expect(onBlur).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Tres cuartos' }));
    expect(input).toHaveValue('1 3/4');
  });

  it('the shortcuts can be reached with the keyboard', async () => {
    const user = userEvent.setup();
    render(<Harness />);

    await user.click(screen.getByLabelText('Cantidad'));
    await user.tab();
    expect(screen.getByRole('button', { name: 'Un cuarto' })).toHaveFocus();
    await user.keyboard('{Enter}');

    expect(screen.getByLabelText('Cantidad')).toHaveValue('1/4');
  });
});

describe('applyFractionShortcut', () => {
  it.each([
    ['', '1/2', '1/2'],
    ['2', '1/3', '2 1/3'],
    ['2 1/4', '3/4', '2 3/4'],
    ['1/4', '1/2', '1/2'],
    ['abc', '1/2', '1/2'],
    ['0', '1/2', '1/2'],
  ])('"%s" + %s → "%s"', (current, fraction, expected) => {
    expect(applyFractionShortcut(current, fraction)).toBe(expected);
  });
});
