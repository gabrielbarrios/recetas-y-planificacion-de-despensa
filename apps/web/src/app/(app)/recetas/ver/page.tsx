import type { Metadata } from 'next';
import { Suspense } from 'react';
import { RecipeDetailScreen } from '@/components/features/recipes/recipe-detail-screen';

export const metadata: Metadata = { title: 'Receta' };

// The recipe comes in the query string (static export: no dynamic segments),
// which is only known in the browser.
export default function RecipeDetailPage() {
  return (
    <Suspense fallback={null}>
      <RecipeDetailScreen />
    </Suspense>
  );
}
