import type { Metadata } from 'next';
import { Suspense } from 'react';
import { SharedRecipeScreen } from '@/components/features/shared-recipe/shared-recipe-screen';

// Private recipes can be shared too: a shared link is never indexed.
export const metadata: Metadata = {
  title: 'Receta compartida',
  robots: { index: false, follow: false },
};

// The token comes in the query string (static export: no dynamic segments).
export default function SharedRecipePage() {
  return (
    <Suspense fallback={null}>
      <SharedRecipeScreen />
    </Suspense>
  );
}
