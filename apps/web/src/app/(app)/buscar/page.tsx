import type { Metadata } from 'next';
import { SearchScreen } from '@/components/features/search/search-screen';

export const metadata: Metadata = { title: 'Buscar' };

export default function SearchPage() {
  return <SearchScreen />;
}
