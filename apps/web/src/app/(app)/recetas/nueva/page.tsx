import type { Metadata } from 'next';
import { NewRecipeScreen } from '@/components/features/recipes/recipe-editor-screens';

export const metadata: Metadata = { title: 'Nueva receta' };

export default function NewRecipePage() {
  return <NewRecipeScreen />;
}
