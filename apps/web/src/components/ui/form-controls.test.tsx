import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { ChipGroup } from './chip-group';
import { DurationField } from './duration-field';
import { ImageUploader } from './image-uploader';
import { NumberField } from './number-field';
import { SegmentedControl } from './segmented-control';

describe('SegmentedControl', () => {
  function Harness() {
    const [value, setValue] = useState<'private' | 'public'>('private');
    return (
      <SegmentedControl
        label="Visibilidad"
        options={[
          { value: 'private', label: 'Privada' },
          { value: 'public', label: 'Pública' },
        ]}
        value={value}
        onChange={setValue}
      />
    );
  }

  it('is a radio group that changes with the arrow keys', async () => {
    const user = userEvent.setup();
    render(<Harness />);

    const group = screen.getByRole('radiogroup', { name: 'Visibilidad' });
    expect(within(group).getByRole('radio', { name: 'Privada' })).toBeChecked();

    await user.tab();
    await user.keyboard('{ArrowRight}');

    expect(within(group).getByRole('radio', { name: 'Pública' })).toBeChecked();
  });
});

describe('ChipGroup', () => {
  const OPTIONS = [
    { value: 'desayuno', label: 'Desayuno' },
    { value: 'comida', label: 'Comida' },
    { value: 'cena', label: 'Cena' },
  ];

  function Harness({ errorMessage }: { errorMessage?: string }) {
    const [value, setValue] = useState<string[]>([]);
    return (
      <ChipGroup
        label="Tipos de comida"
        options={OPTIONS}
        value={value}
        onChange={setValue}
        errorMessage={errorMessage}
        allowSelectAll
      />
    );
  }

  it('each chip is a checkbox toggled with Space', async () => {
    const user = userEvent.setup();
    render(<Harness />);

    const group = screen.getByRole('group', { name: 'Tipos de comida' });
    await user.tab(); // "Marcar todos"
    await user.tab();
    await user.keyboard(' ');

    expect(within(group).getByRole('checkbox', { name: 'Desayuno' })).toBeChecked();
    expect(within(group).getByRole('checkbox', { name: 'Comida' })).not.toBeChecked();
  });

  it('marks and clears all of them', async () => {
    const user = userEvent.setup();
    render(<Harness />);

    await user.click(screen.getByRole('button', { name: 'Marcar todos' }));
    expect(screen.getAllByRole('checkbox').every((box) => (box as HTMLInputElement).checked)).toBe(
      true,
    );
    await user.click(screen.getByRole('button', { name: 'Quitar todos' }));
    expect(screen.getAllByRole('checkbox').some((box) => (box as HTMLInputElement).checked)).toBe(
      false,
    );
  });

  it('shows its error', () => {
    render(<Harness errorMessage="Elige al menos un tipo de comida." />);
    expect(screen.getByText('Elige al menos un tipo de comida.')).toBeInTheDocument();
  });
});

describe('DurationField', () => {
  function Harness({ onValue }: { onValue: (minutes: number | null) => void }) {
    const [value, setValue] = useState<number | null>(null);
    return (
      <>
        <DurationField
          value={value}
          onChange={(next) => {
            setValue(next);
            onValue(next);
          }}
        />
        <button type="button">Fuera</button>
      </>
    );
  }

  it('groups hours and minutes under one legend and reports total minutes', async () => {
    const user = userEvent.setup();
    const onValue = vi.fn();
    render(<Harness onValue={onValue} />);

    expect(screen.getByRole('group', { name: 'Duración' })).toBeInTheDocument();
    await user.type(screen.getByLabelText('Horas'), '1');
    await user.type(screen.getByLabelText('Minutos'), '30');

    expect(onValue).toHaveBeenLastCalledWith(90);
  });

  it('turns 90 minutes into 1 h 30 min on leaving', async () => {
    const user = userEvent.setup();
    const onValue = vi.fn();
    render(<Harness onValue={onValue} />);

    await user.type(screen.getByLabelText('Minutos'), '90');
    await user.click(screen.getByRole('button', { name: 'Fuera' }));

    expect(screen.getByLabelText('Horas')).toHaveValue('1');
    expect(screen.getByLabelText('Minutos')).toHaveValue('30');
    expect(onValue).toHaveBeenLastCalledWith(90);
  });

  it('ignores anything that is not a digit and empties back to "no duration"', async () => {
    const user = userEvent.setup();
    const onValue = vi.fn();
    render(<Harness onValue={onValue} />);
    const minutes = screen.getByLabelText('Minutos');

    await user.type(minutes, '4a5');
    expect(minutes).toHaveValue('45');
    await user.clear(minutes);

    expect(onValue).toHaveBeenLastCalledWith(null);
  });

  it('sets a frequent duration with one press', async () => {
    const user = userEvent.setup();
    const onValue = vi.fn();
    render(<Harness onValue={onValue} />);

    await user.click(screen.getByRole('button', { name: '1 h' }));

    expect(onValue).toHaveBeenLastCalledWith(60);
    expect(screen.getByLabelText('Horas')).toHaveValue('1');
    expect(screen.getByRole('button', { name: '1 h' })).toHaveAttribute('aria-pressed', 'true');
  });
});

describe('NumberField', () => {
  it('steps with its named buttons within the limits', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    function Harness() {
      const [value, setValue] = useState<number | null>(1);
      return (
        <NumberField
          label="Raciones"
          value={value}
          minValue={1}
          maxValue={100}
          decrementLabel="Quitar una ración"
          incrementLabel="Agregar una ración"
          onChange={(next) => {
            setValue(next);
            onChange(next);
          }}
        />
      );
    }
    render(<Harness />);

    await user.click(screen.getByRole('button', { name: 'Agregar una ración' }));
    expect(onChange).toHaveBeenLastCalledWith(2);
    await user.click(screen.getByRole('button', { name: 'Quitar una ración' }));
    expect(onChange).toHaveBeenLastCalledWith(1);
    expect(screen.getByRole('button', { name: 'Quitar una ración' })).toBeDisabled();
  });
});

describe('ImageUploader', () => {
  const TYPES = ['image/jpeg', 'image/png', 'image/webp'];
  const file = (name: string, type: string, size = 1024) =>
    new File([new Uint8Array(size)], name, { type });

  type Prepare = (input: File, signal: AbortSignal) => Promise<{ name: string }>;

  function setup(prepare: Prepare = vi.fn<Prepare>(async (input) => ({ name: input.name }))) {
    const onSelect = vi.fn();
    const onRemove = vi.fn();
    const view = render(
      <ImageUploader
        previewUrl={null}
        alt="Guacamole"
        prepare={prepare}
        onSelect={onSelect}
        onRemove={onRemove}
        acceptedTypes={TYPES}
        canTakePhoto
      />,
    );
    const inputs = view.container.querySelectorAll<HTMLInputElement>('input[type="file"]');
    return { ...view, prepare, onSelect, onRemove, inputs };
  }

  it('offers choosing a file and taking a photo, with the format help', () => {
    const { inputs } = setup();

    expect(screen.getByRole('button', { name: 'Elegir archivo' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Tomar foto' })).toBeInTheDocument();
    expect(screen.getByText('JPG, PNG o WebP. Máximo 5 MB.')).toBeInTheDocument();
    expect(inputs[0]).toHaveAttribute('accept', TYPES.join(','));
    expect(inputs[1]).toHaveAttribute('capture', 'environment');
  });

  it('prepares the chosen file and hands over the result', async () => {
    const { inputs, prepare, onSelect } = setup();

    fireEvent.change(inputs[0] as HTMLInputElement, {
      target: { files: [file('foto.jpg', 'image/jpeg')] },
    });

    await waitFor(() => expect(onSelect).toHaveBeenCalledWith({ name: 'foto.jpg' }));
    expect(prepare).toHaveBeenCalledTimes(1);
  });

  it('refuses a file that is not an image without preparing it', async () => {
    const { inputs, prepare, onSelect } = setup();

    fireEvent.change(inputs[0] as HTMLInputElement, {
      target: { files: [file('lista.pdf', 'application/pdf')] },
    });

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Ese archivo no es una imagen JPG, PNG o WebP.',
    );
    expect(prepare).not.toHaveBeenCalled();
    expect(onSelect).not.toHaveBeenCalled();
  });

  it.each([
    [
      Object.assign(new Error('big'), { problem: 'too-large' }),
      'La foto pesa más de 5 MB. Elige una más ligera.',
    ],
    [new Error('broken'), 'No pudimos abrir esa foto. Prueba con otra.'],
  ])('explains why a picture could not be prepared', async (failure, message) => {
    const prepare = vi.fn<Prepare>().mockRejectedValue(failure);
    const { inputs, onSelect } = setup(prepare);

    fireEvent.change(inputs[0] as HTMLInputElement, {
      target: { files: [file('foto.jpg', 'image/jpeg')] },
    });

    expect(await screen.findByRole('alert')).toHaveTextContent(message);
    expect(onSelect).not.toHaveBeenCalled();
    // The zone is usable again.
    expect(screen.getByRole('button', { name: 'Elegir archivo' })).toBeEnabled();
  });

  it('with a picture: shows it with its text alternative, and lets replace or remove it', async () => {
    const user = userEvent.setup();
    const onRemove = vi.fn();
    render(
      <ImageUploader
        previewUrl="blob:preview"
        alt="Guacamole"
        prepare={async () => ({})}
        onSelect={() => undefined}
        onRemove={onRemove}
        acceptedTypes={TYPES}
        isPendingUpload
      />,
    );

    expect(screen.getByRole('img', { name: 'Guacamole' })).toHaveAttribute('src', 'blob:preview');
    expect(screen.getByText('Se subirá al reconectar')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reemplazar' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Quitar' }));

    expect(onRemove).toHaveBeenCalledTimes(1);
  });

  it('shows progress while preparing and can be cancelled', async () => {
    const user = userEvent.setup();
    const prepare = vi.fn<Prepare>(
      (_file, signal) =>
        new Promise<{ name: string }>((_, reject) => {
          signal.addEventListener('abort', () => reject(new Error('aborted')));
        }),
    );
    const { inputs, onSelect } = setup(prepare);

    fireEvent.change(inputs[0] as HTMLInputElement, {
      target: { files: [file('foto.jpg', 'image/jpeg')] },
    });
    expect(await screen.findByText('Preparando foto…')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Cancelar' }));

    await waitFor(() => expect(screen.queryByText('Preparando foto…')).not.toBeInTheDocument());
    expect(onSelect).not.toHaveBeenCalled();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});
