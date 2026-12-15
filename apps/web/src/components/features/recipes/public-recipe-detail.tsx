'use client';

import type { Recipe } from '@despensa/types';
import { BookOpen, Bookmark, BookmarkCheck, CloudOff, Globe, SearchX } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Badge, Button, ButtonLink, EmptyState, showToast } from '@/components/ui';
import {
  isApiError,
  isNetworkError,
  usePublicRecipe,
  useRecipeCopies,
  useRecipeImageSources,
  useSyncStatus,
  useWorkspace,
  type LocalRecipe,
  type RemoteError,
} from '@/data';
import { PageHeader } from '../shell/page-header';
import { RecipeContent } from './recipe-content';
import { RecipeLoading } from './recipe-states';

/** DESIGN_SYSTEM §8.3, by cause. */
export function remoteErrorText(error: RemoteError, what: string): string {
  if (error.kind === 'rate-limited') {
    const wait =
      error.retryAfterSeconds !== null && error.retryAfterSeconds > 0
        ? error.retryAfterSeconds === 1
          ? '1 segundo'
          : `${Math.ceil(error.retryAfterSeconds)} segundos`
        : 'un minuto';
    return `Demasiados intentos seguidos. Espera ${wait} y vuelve a probar.`;
  }
  if (error.kind === 'network') {
    return `No pudimos cargar ${what}. Revisa tu conexión e inténtalo de nuevo.`;
  }
  return 'Algo salió mal de nuestro lado. Tus datos están a salvo; inténtalo de nuevo en un momento.';
}

interface FoundProps {
  recipe: Recipe;
  /** The user's copy of this recipe, when there is one on the device. */
  copy: LocalRecipe | null;
  /** The server says the user has a copy (made on another device, not synced here yet). */
  savedElsewhere: boolean;
  online: boolean;
  back: { href: string; label: string };
}

/** The detail shows the picture large: ask for the full one when there is a connection. */
const FULL = { size: 'full' } as const;

/** «/recetas/ver/?id=…»: one of the user's recipes. */
function recipeHref(uid: string): string {
  return `/recetas/ver/?id=${uid}`;
}

function PublicRecipe({ recipe, copy, savedElsewhere, online, back }: FoundProps) {
  const { recipeCopies } = useWorkspace();
  const list = useMemo(() => [recipe], [recipe]);
  const image = useRecipeImageSources(list, FULL).get(recipe.uid) ?? null;
  const [isSaving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const saved = copy !== null || savedElsewhere;
  // The button goes away once the copy exists: focus follows to "Ver mi copia".
  const actions = useRef<HTMLDivElement | null>(null);
  const [justSaved, setJustSaved] = useState(false);
  useEffect(() => {
    if (!justSaved || !copy) return;
    actions.current?.querySelector<HTMLElement>('a')?.focus();
    setJustSaved(false);
  }, [justSaved, copy]);

  const save = async () => {
    setSaveError(null);
    setSaving(true);
    try {
      await recipeCopies.save(recipe);
      setJustSaved(true);
      showToast({ variant: 'success', message: 'Guardaste una copia en tus recetas' });
    } catch (error) {
      setSaveError(
        isNetworkError(error)
          ? 'No pudimos guardar la receta: revisa tu conexión e inténtalo de nuevo.'
          : isApiError(error) && error.status === 404
            ? 'Esta receta ya no está disponible: puede que su autor la haya eliminado o hecho privada.'
            : 'No pudimos guardar la receta. Inténtalo de nuevo en un momento.',
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <PageHeader title={recipe.name} back={back} />

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Badge tone="brand" icon={<Globe />}>
          Pública
        </Badge>
        {saved && !recipe.isOwner ? (
          <Badge tone="info" icon={<BookmarkCheck />}>
            Guardada
          </Badge>
        ) : null}
        <span className="text-sm break-words text-fg-muted">
          {recipe.isOwner ? 'Receta tuya' : `De ${recipe.owner.username}`}
        </span>
      </div>

      <div className="mt-6 flex max-w-180 flex-col gap-6">
        {saveError ? <Alert variant="error">{saveError}</Alert> : null}

        <RecipeContent recipe={recipe} image={image} />

        {recipe.isOwner ? null : copy ? (
          <div ref={actions} className="flex flex-col gap-2">
            <p className="text-sm text-fg-muted">
              Ya tienes una copia en tus recetas. Puedes editarla sin cambiar esta receta.
            </p>
            <div className="flex flex-col gap-2 sm:flex-row">
              <ButtonLink
                href={recipeHref(copy.uid)}
                icon={<BookOpen aria-hidden="true" size={20} />}
                className="w-full sm:w-auto"
              >
                Ver mi copia
              </ButtonLink>
            </div>
          </div>
        ) : savedElsewhere ? (
          <p className="text-sm text-fg-muted">
            Ya guardaste una copia desde otro dispositivo. Aparecerá en tus recetas al sincronizar.
          </p>
        ) : online ? (
          <div className="flex flex-col gap-2">
            <p className="text-sm text-fg-muted">
              Se guarda una copia en tus recetas que podrás editar. No incluye dónde comprar cada
              ingrediente.
            </p>
            <div className="flex flex-col gap-2 sm:flex-row">
              <Button
                icon={<Bookmark aria-hidden="true" size={20} />}
                isLoading={isSaving}
                loadingLabel="Guardando…"
                onPress={() => void save()}
                className="w-full sm:w-auto"
              >
                Guardar receta
              </Button>
            </div>
          </div>
        ) : (
          <p className="text-sm text-fg-muted">
            Conéctate a internet para guardar una copia de esta receta en tus recetas.
          </p>
        )}
      </div>
    </>
  );
}

export interface PublicRecipeDetailProps {
  uid: string;
  /** Opened from Buscar: "back" returns there instead of to Recetas. */
  cameFromSearch: boolean;
}

/**
 * A recipe of somebody else (USER_FLOWS §7, TASKS 3.7): its author, no stores
 * and nothing to edit. "Guardar receta" makes a copy of one's own (it needs a
 * connection); once there is one, the screen leads to it instead.
 */
export function PublicRecipeDetail({ uid, cameFromSearch }: PublicRecipeDetailProps) {
  const lookup = usePublicRecipe(uid);
  const copies = useRecipeCopies();
  const { online } = useSyncStatus();
  const copy = copies?.get(uid) ?? null;
  const back = cameFromSearch
    ? { href: '/buscar/', label: 'Buscar' }
    : { href: '/recetas/', label: 'Recetas' };
  const copyLink = copy ? (
    <ButtonLink href={recipeHref(copy.uid)} icon={<BookOpen aria-hidden="true" size={20} />}>
      Ver mi copia
    </ButtonLink>
  ) : null;

  if (lookup.status === 'found') {
    return (
      <PublicRecipe
        recipe={lookup.recipe}
        copy={copy}
        savedElsewhere={lookup.recipe.isSaved}
        online={online}
        back={back}
      />
    );
  }
  if (lookup.status === 'loading' || copies === undefined) {
    return <RecipeLoading heading="Receta" back={back} />;
  }

  if (lookup.status === 'offline') {
    return (
      <>
        <PageHeader title="Receta" back={back} />
        <EmptyState
          icon={<CloudOff aria-hidden="true" />}
          title="Esta receta no está en este dispositivo"
          action={copyLink ?? <ButtonLink href="/recetas/">Ir a mis recetas</ButtonLink>}
        >
          {copy
            ? 'Conéctate a internet para ver la original. Tu copia está en tus recetas y se abre sin conexión.'
            : 'Conéctate a internet para verla. Las recetas que guardas se copian a tus recetas y se abren sin conexión.'}
        </EmptyState>
      </>
    );
  }

  if (lookup.status === 'error') {
    return (
      <>
        <PageHeader title="Receta" back={back} />
        <Alert
          variant="error"
          className="mt-6 max-w-180"
          actions={
            <Button variant="secondary" size="sm" onPress={lookup.retry}>
              Reintentar
            </Button>
          }
        >
          {remoteErrorText(lookup.error, 'la receta')}
        </Alert>
      </>
    );
  }

  return (
    <>
      <PageHeader title="Receta no disponible" back={back} />
      <EmptyState
        icon={<SearchX aria-hidden="true" />}
        title="Esta receta ya no está disponible"
        action={
          copyLink ?? (
            <ButtonLink href={back.href}>
              {cameFromSearch ? 'Volver a Buscar' : 'Ver mis recetas'}
            </ButtonLink>
          )
        }
      >
        Puede que se haya eliminado o que su autor la haya hecho privada.
        {copy ? ' Tu copia sigue en tus recetas.' : ''}
      </EmptyState>
    </>
  );
}
