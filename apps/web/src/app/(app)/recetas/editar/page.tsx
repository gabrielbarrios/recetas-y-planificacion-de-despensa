import type { Metadata } from 'next';
import { Suspense } from 'react';
import { EditRecipeScreen } from '@/components/features/recipes/recipe-editor-screens';

export const metadata: Metadata = { title: 'Editar receta' };

// The recipe comes in the query string (static export: no dynamic segments),
// which is only known in the browser.
export default function EditRecipePage() {
  return (
    <Suspense fallback={null}>
      <EditRecipeScreen />
    </Suspense>
  );
}
