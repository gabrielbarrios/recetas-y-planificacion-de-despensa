import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { LocalPlan } from '@/data';
import { PlanCard } from './plan-card';

vi.mock('next/link', () => ({
  default: ({ href, children, ...props }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

const plan = {
  uid: 'plan-1',
  name: 'Lunes en casa',
  planType: 'day',
  startDate: '2026-12-07',
  endDate: '2026-12-07',
  mealTypes: ['cena'],
  meals: [{ date: '2026-12-07', mealType: 'cena', recipeUid: 'r1', recipeName: 'Sopa' }],
  syncState: 'synced',
} as unknown as LocalPlan;

describe('PlanCard: shopping progress', () => {
  const card = (shopping?: { checked: number; total: number }) =>
    render(<PlanCard plan={plan} today="2026-12-01" shopping={shopping} onDelete={() => {}} />);

  it('shows «12 de 30 comprados» with a decorative bar once something is bought', () => {
    const { container } = card({ checked: 12, total: 30 });

    expect(screen.getByText('12 de 30 comprados')).toBeInTheDocument();
    const bar = container.querySelector<HTMLElement>('[aria-hidden="true"] > div');
    expect(bar?.style.width).toBe('40%');
  });

  it('shows nothing while the list has no progress, or the plan has no list', () => {
    card({ checked: 0, total: 30 });
    expect(screen.queryByText(/comprados/)).toBeNull();

    card();
    expect(screen.queryByText(/comprados/)).toBeNull();
  });
});
