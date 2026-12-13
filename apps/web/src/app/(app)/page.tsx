import type { Metadata } from 'next';
import { HomeScreen } from '@/components/features/plans/plan-lists';

export const metadata: Metadata = { title: 'Home' };

export default function HomePage() {
  return <HomeScreen />;
}
