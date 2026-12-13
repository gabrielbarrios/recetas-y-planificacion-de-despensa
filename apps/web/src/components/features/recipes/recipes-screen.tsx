'use client';

import {
  EMPTY_RECIPE_FILTERS,
  filterRecipes,
  hasActiveFilters,
  type RecipeFilters,
} from '@despensa/shared';
import { CookingPot, Plus, SearchX } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Button,
  ButtonLink,
  EmptyState,
  Skeleton,
  SkeletonGroup,
  plural,
  useAnnouncer,
} from '@/components/ui';
import {
  useDailySelection,
  useLibraryRecipes,
  useMealTypes,
  useRecipeImageSources,
  type LibraryRecipe,
} from '@/data';
import { PageHeader } from '../shell/page-header';
import { RecipeCard } from './recipe-card';
import { RecipeFiltersPanel } from './recipe-filters-panel';

/** Cards added by each press of "Cargar más recetas" (DESIGN_SYSTEM §5.19). */
export const RECIPES_PAGE_SIZE = 18;

const GRID = 'grid grid-cols-2 gap-3 sm:grid-cols-3 md:gap-4 lg:grid-cols-4';
const NO_MEAL_TYPES: ReadonlyArray<{ key: string; name: string }> = [];

function RecipeGrid({ recipes }: { recipes: readonly LibraryRecipe[] }) {
  const sources = useRecipeImageSources(recipes);
  return (
    <ul className={GRID}>
      {recipes.map((recipe) => (
        <li key={recipe.uid} data-recipe-card>
          <RecipeCard
            uid={recipe.uid}
            name={recipe.name}
            imageUrl={sources.get(recipe.uid) ?? null}
            isPending={recipe.syncState === 'pending'}
            isSaved={recipe.savedUid !== undefined}
            isUnavailable={recipe.unavailable === true}
          />
        </li>
      ))}
    </ul>
  );
}

/**
 * Recetas (USER_FLOWS §4, TASKS 2.19 and 3.8). Without filters: six recipes
 * picked for today, with "Ver todas". With filters or after "Ver todas":
 * every match, 18 at a time. The user's own recipes and the ones saved from
 * other people are listed together (decision Q-08), the saved ones marked.
 * Everything is read from the device.
 */
export function RecipesScreen() {
  const recipes = useLibraryRecipes();
  const mealTypes = useMealTypes();
  const daily = useDailySelection(recipes?.length);
  const [filters, setFilters] = useState<RecipeFilters>(EMPTY_RECIPE_FILTERS);
  const [showAll, setShowAll] = useState(false);
  const [limit, setLimit] = useState(RECIPES_PAGE_SIZE);
  const { announce, region } = useAnnouncer();
  const grid = useRef<HTMLDivElement | null>(null);
  /** Index of the first card added by the last "Cargar más", to move focus to it. */
  const [focusFrom, setFocusFrom] = useState<number | null>(null);

  const filtering = hasActiveFilters(filters);
  const matches = useMemo(
    () => (recipes ? filterRecipes(recipes, filters) : []),
    [recipes, filters],
  );
  const todays = useMemo(() => {
    if (!recipes || !daily) return null;
    const byUid = new Map(recipes.map((recipe) => [recipe.uid, recipe]));
    return daily.flatMap((uid) => byUid.get(uid) ?? []);
  }, [recipes, daily]);

  useEffect(() => {
    if (focusFrom === null) return;
    const cards = grid.current?.querySelectorAll<HTMLElement>('[data-recipe-card] a');
    cards?.[focusFrom]?.focus();
    setFocusFrom(null);
  }, [focusFrom]);

  const changeFilters = (next: RecipeFilters) => {
    setFilters(next);
    setLimit(RECIPES_PAGE_SIZE);
  };

  const header = (
    <>
      <PageHeader title="Recetas" />
      {region}
    </>
  );

  if (recipes === undefined || (recipes.length > 0 && daily === undefined && !filtering)) {
    return (
      <>
        {header}
        <SkeletonGroup label="Cargando recetas…" className={`mt-6 ${GRID}`}>
          {Array.from({ length: 6 }, (_, index) => (
            <Skeleton key={index} className="aspect-square w-full rounded-lg" />
          ))}
        </SkeletonGroup>
      </>
    );
  }

  if (recipes.length === 0) {
    return (
      <>
        {header}
        <EmptyState
          icon={<CookingPot aria-hidden="true" />}
          title="Tu recetario está vacío"
          action={
            <>
              <ButtonLink href="/recetas/nueva/" icon={<Plus aria-hidden="true" size={20} />}>
                Nueva receta
              </ButtonLink>
              <ButtonLink href="/buscar/" variant="link">
                Buscar recetas
              </ButtonLink>
            </>
          }
        >
          Agrega tu primera receta o guarda una de otras personas.
        </EmptyState>
      </>
    );
  }

  const showsToday = !filtering && !showAll && todays !== null;
  const visible = showsToday ? todays : matches.slice(0, limit);
  const remaining = showsToday ? 0 : matches.length - visible.length;

  const loadMore = () => {
    const added = Math.min(RECIPES_PAGE_SIZE, remaining);
    setFocusFrom(visible.length);
    setLimit((current) => current + RECIPES_PAGE_SIZE);
    announce(`Se cargaron ${plural(added, 'receta', 'recetas')} más`);
  };

  return (
    <>
      {header}
      <div className="mt-4 flex flex-col gap-5">
        <div>
          <ButtonLink href="/recetas/nueva/" icon={<Plus aria-hidden="true" size={20} />}>
            Nueva receta
          </ButtonLink>
        </div>

        <RecipeFiltersPanel
          filters={filters}
          onChange={changeFilters}
          mealTypes={mealTypes ?? NO_MEAL_TYPES}
        />

        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <h2 className="text-xl text-fg">
            {showsToday ? 'Para hoy' : filtering ? 'Resultados' : 'Todas tus recetas'}
          </h2>
          <p role="status" aria-live="polite" className="text-sm text-fg-muted tabular-nums">
            {showsToday
              ? `${visible.length} de ${plural(recipes.length, 'receta', 'recetas')}`
              : plural(matches.length, 'receta', 'recetas')}
          </p>
        </div>

        {visible.length === 0 ? (
          <EmptyState
            icon={<SearchX aria-hidden="true" />}
            title="Ninguna receta coincide"
            action={
              <Button variant="secondary" onPress={() => changeFilters(EMPTY_RECIPE_FILTERS)}>
                Limpiar filtros
              </Button>
            }
            className="my-6"
          >
            Prueba con menos filtros.
          </EmptyState>
        ) : (
          <div ref={grid}>
            <RecipeGrid recipes={visible} />
          </div>
        )}

        {showsToday ? (
          <div className="flex justify-center">
            <Button
              variant="secondary"
              onPress={() => {
                setShowAll(true);
                setLimit(RECIPES_PAGE_SIZE);
              }}
              className="w-full md:w-auto"
            >
              Ver todas
            </Button>
          </div>
        ) : visible.length > 0 ? (
          <div className="flex flex-col items-center gap-3">
            <p className="text-sm text-fg-muted tabular-nums">
              {remaining > 0
                ? `Mostrando ${visible.length} de ${plural(matches.length, 'receta', 'recetas')}`
                : matches.length > RECIPES_PAGE_SIZE
                  ? 'Ya viste todas las recetas'
                  : null}
            </p>
            {remaining > 0 ? (
              <Button variant="secondary" onPress={loadMore} className="w-full md:w-auto">
                Cargar más recetas
              </Button>
            ) : null}
            {!filtering && todays !== null ? (
              <Button variant="link" className="text-sm" onPress={() => setShowAll(false)}>
                Ver solo las de hoy
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>
    </>
  );
}
