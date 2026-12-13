'use client';

import { useSearchParams } from 'next/navigation';
import { useMemo } from 'react';
import { Alert, ButtonLink } from '@/components/ui';
import { useRecipe, useRecipeImageSources } from '@/data';
import { PageHeader } from '../shell/page-header';
import { RecipeForm } from './recipe-form';
import { RecipeLoading, RecipeNotFound } from './recipe-states';

/** /recetas/nueva/ */
export function NewRecipeScreen() {
  return (
    <>
      <PageHeader title="Nueva receta" back={{ href: '/recetas/', label: 'Recetas' }} />
      <RecipeForm />
    </>
  );
}

/** /recetas/editar/?id=<uid> */
export function EditRecipeScreen() {
  const uid = useSearchParams().get('id');
  const lookup = useRecipe(uid);
  const recipe = lookup.status === 'found' ? lookup.recipe : null;
  const list = useMemo(() => (recipe ? [recipe] : []), [recipe]);
  const sources = useRecipeImageSources(list);

  if (lookup.status === 'loading') return <RecipeLoading heading="Editar receta" />;
  if (!recipe) return <RecipeNotFound />;

  const back = { href: `/recetas/ver/?id=${recipe.uid}`, label: recipe.name };
  if (!recipe.isOwner) {
    return (
      <>
        <PageHeader title="Editar receta" back={back} />
        <Alert
          variant="info"
          announce="none"
          className="mt-6 max-w-180"
          title="Esta receta es de otra persona"
          actions={
            <ButtonLink href={back.href} variant="secondary" size="sm">
              Volver a la receta
            </ButtonLink>
          }
        >
          Solo quien la creó puede cambiarla.
        </Alert>
      </>
    );
  }

  return (
    <>
      <PageHeader title="Editar receta" back={back} />
      {/* One form per recipe: its values are read when it mounts. */}
      <RecipeForm key={recipe.uid} recipe={recipe} imageSource={sources.get(recipe.uid) ?? null} />
    </>
  );
}
