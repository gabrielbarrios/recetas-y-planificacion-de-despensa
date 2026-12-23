'use client';

import { COST_LABELS, DIFFICULTY_LABELS, formatDuration, unitLabel } from '@despensa/shared';
import type { Recipe } from '@despensa/types';
import { useState } from 'react';
import { Badge, plural } from '@/components/ui';
import { useMealTypes } from '@/data';
import { RecipeVideo } from './recipe-video';

const SECTION = 'rounded-lg border border-line bg-surface p-4 shadow-xs md:p-5';

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-sm text-fg-muted">{label}</dt>
      <dd className="text-base font-medium text-fg">{children}</dd>
    </div>
  );
}

export interface RecipeContentProps {
  recipe: Pick<
    Recipe,
    | 'name'
    | 'servings'
    | 'durationMinutes'
    | 'difficulty'
    | 'cost'
    | 'mealTypes'
    | 'ingredients'
    | 'steps'
  > & {
    /** YouTube link; recipes stored before videos existed lack it. */
    videoUrl?: string | null;
  };
  /** Where the picture is loaded from; null when there is none. */
  image: string | null;
  /**
   * Name of the store of a line ("dónde comprar"). Left out for recipes of
   * other people: stores are private to their owner.
   */
  storeOf?: (item: Recipe['ingredients'][number]) => string | null;
}

/**
 * What a recipe is, the same for one's own and for somebody else's: picture,
 * facts, ingredients, steps and, when it has one, its video. The names of the
 * meal types come from the account's catalog.
 */
export function RecipeContent(props: RecipeContentProps) {
  const mealTypes = useMealTypes();
  return <RecipeContentView {...props} mealTypes={mealTypes} />;
}

export interface RecipeContentViewProps extends RecipeContentProps {
  /** Names of the meal types; a missing one shows its key. */
  mealTypes: ReadonlyArray<{ key: string; name: string }> | undefined;
}

/** `RecipeContent` without an open account (a shared recipe seen by a visitor). */
export function RecipeContentView({ recipe, image, storeOf, mealTypes }: RecipeContentViewProps) {
  const [imageFailed, setImageFailed] = useState<string | null>(null);
  const mealTypeNames = recipe.mealTypes.map(
    (key) => mealTypes?.find((item) => item.key === key)?.name ?? key,
  );

  return (
    <>
      {image && imageFailed !== image ? (
        <img
          src={image}
          alt={recipe.name}
          decoding="async"
          onError={() => setImageFailed(image)}
          className="aspect-4/3 w-full rounded-lg bg-neutral-800 object-cover md:aspect-video"
        />
      ) : null}

      <dl className={`grid grid-cols-2 gap-4 sm:grid-cols-4 ${SECTION}`}>
        <Fact label="Raciones">{recipe.servings}</Fact>
        <Fact label="Duración">
          {recipe.durationMinutes === null ? 'Sin definir' : formatDuration(recipe.durationMinutes)}
        </Fact>
        <Fact label="Dificultad">
          {recipe.difficulty ? DIFFICULTY_LABELS[recipe.difficulty] : 'Sin definir'}
        </Fact>
        <Fact label="Costo">
          {recipe.cost
            ? `${COST_LABELS[recipe.cost].symbol} ${COST_LABELS[recipe.cost].name}`
            : 'Sin definir'}
        </Fact>
        <div className="col-span-full flex flex-col gap-1.5">
          <dt className="text-sm text-fg-muted">Tipos de comida</dt>
          <dd className="flex flex-wrap gap-1.5">
            {mealTypeNames.map((name) => (
              <Badge key={name} tone="accent">
                {name}
              </Badge>
            ))}
          </dd>
        </div>
      </dl>

      <section aria-labelledby="receta-ver-ingredientes">
        <h2 id="receta-ver-ingredientes" className="text-xl text-fg">
          Ingredientes
        </h2>
        <ul className={`mt-3 divide-y divide-line ${SECTION} py-1 md:py-1`}>
          {recipe.ingredients.map((item, index) => {
            const unit = unitLabel(
              { name: item.unitName, namePlural: item.unitNamePlural },
              item.quantity,
            ).toLocaleLowerCase('es-MX');
            const store = storeOf?.(item) ?? null;
            return (
              <li
                key={`${item.ingredientUid}-${index}`}
                className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 py-3"
              >
                <span className="font-semibold text-fg tabular-nums">
                  {item.quantity.text} {unit}
                </span>
                <span className="min-w-0 break-words text-fg">{item.ingredientName}</span>
                {store ? (
                  <span className="ml-auto text-sm text-fg-muted">
                    <span className="sr-only">Dónde comprar: </span>
                    {store}
                  </span>
                ) : null}
              </li>
            );
          })}
        </ul>
      </section>

      <section aria-labelledby="receta-ver-pasos">
        <h2 id="receta-ver-pasos" className="text-xl text-fg">
          Preparación
        </h2>
        <ol className="mt-3 flex flex-col gap-3">
          {recipe.steps.map((step, index) => (
            <li key={index} className={`flex gap-3 ${SECTION}`}>
              <span
                aria-hidden="true"
                className="flex size-7 shrink-0 items-center justify-center rounded-full bg-accent-soft text-sm font-semibold text-accent tabular-nums"
              >
                {index + 1}
              </span>
              <p className="min-w-0 flex-1 break-words whitespace-pre-line text-fg">
                <span className="sr-only">Paso {index + 1}: </span>
                {step.text}
              </p>
            </li>
          ))}
        </ol>
        <p className="mt-2 text-sm text-fg-muted">{plural(recipe.steps.length, 'paso', 'pasos')}</p>
      </section>

      {/* Right after the steps, where the form asks for it (TASKS O.4). */}
      <RecipeVideo recipeName={recipe.name} videoUrl={recipe.videoUrl} />
    </>
  );
}
