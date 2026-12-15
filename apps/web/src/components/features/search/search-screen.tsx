'use client';

import { EMPTY_RECIPE_FILTERS, hasActiveFilters } from '@despensa/shared';
import type { PublicRecipeSummary } from '@despensa/types';
import { CloudOff, Globe, SearchX } from 'lucide-react';
import { useEffect, useRef } from 'react';
import {
  Alert,
  Button,
  ButtonLink,
  EmptyState,
  Skeleton,
  SkeletonGroup,
  cx,
  plural,
  useAnnouncer,
} from '@/components/ui';
import {
  resolveMediaUrl,
  useMealTypes,
  usePublicRecipeSearch,
  useRecipeCopies,
  useSyncStatus,
} from '@/data';
import { remoteErrorText } from '../recipes/public-recipe-detail';
import { RecipeCard } from '../recipes/recipe-card';
import { RecipeFiltersPanel } from '../recipes/recipe-filters-panel';
import { PageHeader } from '../shell/page-header';
import { SectionScreen } from '../shell/section-placeholder';

/** Recipes per page of GET /recipes/public (DESIGN_SYSTEM §5.19). */
const PAGE_SIZE = 18;
/** Dense grid (DESIGN_SYSTEM §3.6): 2, 3 or 6 columns, so 18 cards always fill whole rows. */
const GRID = 'grid grid-cols-2 gap-3 sm:grid-cols-3 md:gap-4 xl:grid-cols-6';
const NO_MEAL_TYPES: ReadonlyArray<{ key: string; name: string }> = [];

/** Placeholders of one page; on phones only the first six, so the page does not grow three screens. */
function PageSkeletons({ compactOnPhones = false }: { compactOnPhones?: boolean }) {
  return Array.from({ length: PAGE_SIZE }, (_, index) => (
    <Skeleton
      key={index}
      className={cx(
        'aspect-square w-full rounded-lg',
        compactOnPhones && index >= 6 && 'hidden sm:block',
      )}
    />
  ));
}

function ResultCard({ recipe, isSaved }: { recipe: PublicRecipeSummary; isSaved: boolean }) {
  return (
    <RecipeCard
      uid={recipe.uid}
      name={recipe.name}
      imageUrl={recipe.image ? resolveMediaUrl(recipe.image.thumbnailUrl) : null}
      isOwn={recipe.isOwner}
      isSaved={!recipe.isOwner && isSaved}
      // One's own recipe opens its normal page; "back" from the others returns here.
      href={recipe.isOwner ? undefined : `/recetas/ver/?id=${recipe.uid}&from=buscar`}
    />
  );
}

/**
 * Buscar (USER_FLOWS §7, TASKS 3.6): public recipes of everybody, asked to the
 * server. Without filters, the selection of the day; with them, current
 * results. The one section that needs a connection, and it says so.
 */
export function SearchScreen() {
  const { online } = useSyncStatus();
  const { state, search } = usePublicRecipeSearch(online);
  const mealTypes = useMealTypes();
  const copies = useRecipeCopies();
  const { announce, region } = useAnnouncer();
  const grid = useRef<HTMLDivElement | null>(null);
  const end = useRef<HTMLParagraphElement | null>(null);
  // Results survive leaving the section: only an append made while it is on
  // screen moves the focus.
  const handledAppend = useRef(state.lastAdded?.id ?? 0);

  const { lastAdded } = state;
  useEffect(() => {
    if (!lastAdded || lastAdded.id === handledAppend.current) return;
    handledAppend.current = lastAdded.id;
    if (lastAdded.count === 0) {
      announce('No hay más recetas');
      end.current?.focus();
      return;
    }
    announce(`Se cargaron ${plural(lastAdded.count, 'receta', 'recetas')} más`);
    // Focus follows the content: the first card that was not there before.
    const cards = grid.current?.querySelectorAll<HTMLElement>('[data-recipe-card] a');
    cards?.[lastAdded.from]?.focus();
  }, [lastAdded, announce]);

  if (!online) {
    return (
      <SectionScreen
        heading="Buscar"
        icon={<CloudOff aria-hidden="true" />}
        title="Buscar necesita conexión"
        action={<ButtonLink href="/recetas/">Ir a mis recetas</ButtonLink>}
      >
        Tus recetas y planes siguen disponibles sin internet.
      </SectionScreen>
    );
  }

  const { filters, status, items, total, hasMore, loadingMore, loadMoreError, error } = state;
  const filtering = hasActiveFilters(filters);
  const isLoading = status === 'idle' || status === 'loading';
  const count =
    status !== 'ready'
      ? ''
      : total === 0
        ? filtering
          ? 'No hay recetas con esos filtros'
          : 'Todavía no hay recetas públicas'
        : plural(total, 'receta', 'recetas');

  return (
    <>
      <PageHeader title="Buscar">Recetas públicas de todas las personas.</PageHeader>
      {region}

      <div className="mt-4 flex flex-col gap-5">
        <RecipeFiltersPanel
          filters={filters}
          onChange={(next) => search.setFilters(next)}
          onSubmit={() => search.submit()}
          mealTypes={mealTypes ?? NO_MEAL_TYPES}
        />

        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <h2 className="text-xl text-fg">{filtering ? 'Resultados' : 'Para descubrir hoy'}</h2>
          {/* In the page from the start; only its text changes (DESIGN_SYSTEM §7.6). */}
          <p role="status" aria-live="polite" className="text-sm text-fg-muted tabular-nums">
            {count}
          </p>
        </div>

        {isLoading ? (
          <SkeletonGroup label="Cargando recetas…" className={GRID}>
            <PageSkeletons />
          </SkeletonGroup>
        ) : status === 'error' && error ? (
          <Alert
            variant="error"
            actions={
              <Button variant="secondary" size="sm" onPress={() => search.retry()}>
                Reintentar
              </Button>
            }
          >
            {remoteErrorText(error, 'las recetas')}
          </Alert>
        ) : items.length === 0 ? (
          filtering ? (
            <EmptyState
              icon={<SearchX aria-hidden="true" />}
              title="No encontramos recetas con esa búsqueda"
              action={
                <Button variant="secondary" onPress={() => search.setFilters(EMPTY_RECIPE_FILTERS)}>
                  Quitar filtros
                </Button>
              }
              className="my-6"
            >
              Revisa la ortografía o quita algún filtro.
            </EmptyState>
          ) : (
            <EmptyState
              icon={<Globe aria-hidden="true" />}
              title="Todavía no hay recetas públicas"
              action={<ButtonLink href="/recetas/">Ir a mis recetas</ButtonLink>}
              className="my-6"
            >
              Haz pública una de las tuyas para que otras personas la encuentren.
            </EmptyState>
          )
        ) : (
          <>
            <div ref={grid}>
              <ul className={GRID}>
                {items.map((recipe) => (
                  <li key={recipe.uid} data-recipe-card>
                    <ResultCard
                      recipe={recipe}
                      // The server knows of copies made on other devices; the
                      // device, of the one just made here.
                      isSaved={recipe.isSaved || copies?.has(recipe.uid) === true}
                    />
                  </li>
                ))}
              </ul>
            </div>

            {loadingMore ? (
              <SkeletonGroup label="Cargando más recetas…" delayMs={0} className={GRID}>
                <PageSkeletons compactOnPhones />
              </SkeletonGroup>
            ) : null}

            {loadMoreError ? (
              <Alert
                variant="error"
                actions={
                  <Button variant="secondary" size="sm" onPress={() => search.retry()}>
                    Reintentar
                  </Button>
                }
              >
                {loadMoreError.kind === 'rate-limited'
                  ? remoteErrorText(loadMoreError, 'más recetas')
                  : 'No se pudieron cargar más recetas.'}
              </Alert>
            ) : null}

            <div className="flex flex-col items-center gap-3">
              <p ref={end} tabIndex={-1} className="text-sm text-fg-muted tabular-nums">
                {hasMore
                  ? `Mostrando ${items.length} de ${plural(total, 'receta', 'recetas')}`
                  : items.length > PAGE_SIZE
                    ? 'Ya viste todas las recetas'
                    : null}
              </p>
              {hasMore && !loadMoreError ? (
                <Button
                  variant="secondary"
                  isLoading={loadingMore}
                  loadingLabel="Cargando…"
                  onPress={() => void search.loadMore()}
                  className="w-full md:w-auto"
                >
                  Cargar más recetas
                </Button>
              ) : null}
            </div>
          </>
        )}
      </div>
    </>
  );
}
