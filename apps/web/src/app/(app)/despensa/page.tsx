import type { Metadata } from 'next';
import { PantryScreen } from '@/components/features/plans/plan-lists';

export const metadata: Metadata = { title: 'Despensa' };

export default function PantryPage() {
  return <PantryScreen />;
}
