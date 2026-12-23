import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { Checkbox } from './checkbox';

function Harness({ boxOnly }: { boxOnly?: boolean }) {
  const [checked, setChecked] = useState(false);
  return (
    <Checkbox boxOnly={boxOnly} isSelected={checked} onChange={setChecked}>
      <span>740 ml de leche</span>
    </Checkbox>
  );
}

describe('Checkbox', () => {
  it('by default the whole row, text included, toggles it', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(screen.getByText('740 ml de leche'));
    expect(screen.getByRole('checkbox', { name: '740 ml de leche' })).toBeChecked();
  });

  it('boxOnly: the text names it but does not toggle it; the box and the keyboard do', async () => {
    const user = userEvent.setup();
    render(<Harness boxOnly />);
    const box = screen.getByRole('checkbox', { name: '740 ml de leche' });

    await user.click(screen.getByText('740 ml de leche'));
    expect(box).not.toBeChecked();

    await user.click(box.closest('label') as HTMLElement);
    expect(box).toBeChecked();

    box.focus();
    await user.keyboard(' ');
    expect(box).not.toBeChecked();
  });
});
