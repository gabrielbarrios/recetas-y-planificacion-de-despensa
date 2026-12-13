import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { ComboBox, EMPTY_COMBO_VALUE, type ComboBoxOption, type ComboBoxValue } from './combo-box';

const OPTIONS: ComboBoxOption[] = [
  { uid: 'aguacate', name: 'Aguacate', aliases: ['palta'], scope: 'global' },
  { uid: 'ajo', name: 'Ajo', scope: 'global' },
  { uid: 'limon', name: 'Limón', scope: 'global' },
  { uid: 'chile', name: 'Chile de mi huerto', scope: 'custom' },
];

function Harness({
  onValue,
  errorMessage,
  initial = EMPTY_COMBO_VALUE,
}: {
  onValue?: (value: ComboBoxValue) => void;
  errorMessage?: string;
  initial?: ComboBoxValue;
}) {
  const [value, setValue] = useState<ComboBoxValue>(initial);
  return (
    <ComboBox
      label="Ingrediente"
      options={OPTIONS}
      value={value}
      errorMessage={errorMessage}
      newValueHint="Se guardará en tu catálogo"
      onChange={(next) => {
        setValue(next);
        onValue?.(next);
      }}
    />
  );
}

function describedBy(element: HTMLElement): string {
  const ids = (element.getAttribute('aria-describedby') ?? '').split(' ').filter(Boolean);
  return ids.map((id) => document.getElementById(id)?.textContent ?? '').join(' ');
}

describe('ComboBox', () => {
  it('is a labelled combobox that starts closed', () => {
    render(<Harness />);

    const input = screen.getByRole('combobox', { name: 'Ingrediente' });
    expect(input).toHaveAttribute('aria-expanded', 'false');
    expect(input).toHaveAttribute('aria-autocomplete', 'list');
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });

  it('filters while typing, ignoring case and accents, and offers to add what is new', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const input = screen.getByRole('combobox', { name: 'Ingrediente' });

    await user.type(input, 'LIMO');

    expect(input).toHaveAttribute('aria-expanded', 'true');
    const options = within(screen.getByRole('listbox')).getAllByRole('option');
    expect(options.map((option) => option.textContent)).toEqual(['Limón', 'Agregar «LIMO»']);
    // Nothing is highlighted until the user moves: Enter keeps the text.
    expect(input).not.toHaveAttribute('aria-activedescendant');
    expect(screen.getByRole('status')).toHaveTextContent('1 opción disponible');
  });

  it('marks the entries the user created', async () => {
    const user = userEvent.setup();
    render(<Harness />);

    await user.type(screen.getByRole('combobox'), 'chile');

    expect(screen.getByRole('option', { name: /Chile de mi huerto/ })).toHaveTextContent('Tuyo');
  });

  it('picks an option with the arrow keys and Enter', async () => {
    const user = userEvent.setup();
    const onValue = vi.fn();
    render(<Harness onValue={onValue} />);
    const input = screen.getByRole('combobox');

    await user.type(input, 'a');
    await user.keyboard('{ArrowDown}');
    const active = document.getElementById(input.getAttribute('aria-activedescendant') ?? '');
    expect(active).toHaveTextContent('Ajo');
    await user.keyboard('{ArrowDown}{Enter}');

    expect(onValue).toHaveBeenLastCalledWith({ text: 'Aguacate', uid: 'aguacate' });
    expect(input).toHaveValue('Aguacate');
    expect(input).toHaveAttribute('aria-expanded', 'false');
    expect(input).toHaveFocus();
  });

  it('creates a new value from the last row or with Enter on the text', async () => {
    const user = userEvent.setup();
    const onValue = vi.fn();
    render(<Harness onValue={onValue} />);
    const input = screen.getByRole('combobox');

    await user.type(input, 'Epazote fresco');
    expect(screen.getByText('Sin coincidencias en el catálogo')).toBeInTheDocument();
    await user.keyboard('{ArrowUp}');
    expect(
      document.getElementById(input.getAttribute('aria-activedescendant') ?? ''),
    ).toHaveTextContent('Agregar «Epazote fresco»');
    await user.keyboard('{Enter}');

    expect(onValue).toHaveBeenLastCalledWith({ text: 'Epazote fresco', uid: null });
    expect(input).toHaveAttribute('aria-expanded', 'false');
    expect(describedBy(input)).toBe('Se guardará en tu catálogo');

    await user.clear(input);
    await user.type(input, 'Quelites{Enter}');
    expect(onValue).toHaveBeenLastCalledWith({ text: 'Quelites', uid: null });
  });

  it('a typed name that already exists selects that entry, also by synonym', async () => {
    const user = userEvent.setup();
    const onValue = vi.fn();
    render(<Harness onValue={onValue} />);
    const input = screen.getByRole('combobox');

    await user.type(input, '  palta');

    expect(onValue).toHaveBeenLastCalledWith({ text: '  palta', uid: 'aguacate' });
    // Nothing new to add: the row is not offered.
    expect(screen.queryByRole('option', { name: /Agregar/ })).not.toBeInTheDocument();

    await user.clear(input);
    await user.type(input, 'limon');
    expect(onValue).toHaveBeenLastCalledWith({ text: 'limon', uid: 'limon' });
  });

  it('keeps free text on blur, without the stray spaces', async () => {
    const user = userEvent.setup();
    const onValue = vi.fn();
    render(<Harness onValue={onValue} />);
    const input = screen.getByRole('combobox');

    await user.type(input, 'Flor de   calabaza ');
    await user.tab();

    expect(input).toHaveValue('Flor de calabaza');
    expect(onValue).toHaveBeenLastCalledWith({ text: 'Flor de calabaza', uid: null });
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });

  it('Escape closes the list first and clears the text after', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const input = screen.getByRole('combobox');

    await user.type(input, 'aj');
    await user.keyboard('{Escape}');
    expect(input).toHaveAttribute('aria-expanded', 'false');
    expect(input).toHaveValue('aj');

    await user.keyboard('{Escape}');
    expect(input).toHaveValue('');
  });

  it('opens with suggestions on a click and picks with the pointer', async () => {
    const user = userEvent.setup();
    const onValue = vi.fn();
    render(<Harness onValue={onValue} />);
    const input = screen.getByRole('combobox');

    await user.click(input);
    expect(within(screen.getByRole('listbox')).getAllByRole('option')).toHaveLength(4);
    await user.click(screen.getByRole('option', { name: 'Ajo' }));

    expect(onValue).toHaveBeenLastCalledWith({ text: 'Ajo', uid: 'ajo' });
    expect(input).toHaveFocus();
  });

  it('shows its error and marks the input invalid', () => {
    render(<Harness errorMessage="Escribe el ingrediente." />);

    const input = screen.getByRole('combobox');
    expect(input).toBeInvalid();
    expect(describedBy(input)).toBe('Escribe el ingrediente.');
  });
});
