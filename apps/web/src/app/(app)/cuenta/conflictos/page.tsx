import type { Metadata } from 'next';
import { ConflictsScreen } from '@/components/features/account/conflicts-screen';

export const metadata: Metadata = { title: 'Conflictos de sincronización' };

export default function ConflictsPage() {
  return <ConflictsScreen />;
}
