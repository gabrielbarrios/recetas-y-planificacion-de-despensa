'use client';

import { SearchX } from 'lucide-react';
import { ButtonLink, EmptyState, Skeleton, SkeletonGroup, SkeletonText } from '@/components/ui';
import { PageHeader } from '../shell/page-header';

const BACK = { href: '/recetas/', label: 'Recetas' };

/** The recipe asked for is not on this device: never existed, was deleted, or the link is wrong. */
export function RecipeNotFound() {
  return (
    <>
      <PageHeader title="Receta no disponible" back={BACK} />
      <EmptyState
        icon={<SearchX aria-hidden="true" />}
        title="Esta receta ya no está disponible"
        action={<ButtonLink href="/recetas/">Ver mis recetas</ButtonLink>}
      >
        Puede que la hayas eliminado en este u otro dispositivo.
      </EmptyState>
    </>
  );
}

export function RecipeLoading({
  heading,
  back = BACK,
}: {
  heading: string;
  back?: { href: string; label: string };
}) {
  return (
    <>
      <PageHeader title={heading} back={back} />
      <SkeletonGroup label="Cargando receta…" className="mt-6 flex max-w-180 flex-col gap-6">
        <Skeleton className="aspect-4/3 w-full rounded-lg md:aspect-video" />
        <SkeletonText />
        <SkeletonText />
      </SkeletonGroup>
    </>
  );
}
