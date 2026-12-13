import type { Metadata } from 'next';
import { NewPlanScreen } from '@/components/features/plans/new-plan-screen';

export const metadata: Metadata = { title: 'Nuevo plan' };

export default function NewPlanPage() {
  return <NewPlanScreen />;
}
