import type { Metadata } from 'next';
import { RecipesScreen } from '@/components/features/recipes/recipes-screen';

export const metadata: Metadata = { title: 'Recetas' };

export default function RecipesPage() {
  return <RecipesScreen />;
}
