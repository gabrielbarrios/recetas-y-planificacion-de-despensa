'use client';

import type { Recipe } from '@despensa/types';
import {
  Bookmark,
  BookmarkCheck,
  BookmarkX,
  CloudOff,
  CloudUpload,
  Globe,
  SearchX,
} from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import {
  Alert,
  Badge,
  Button,
  ButtonLink,
  ConfirmDialog,
  EmptyState,
  showToast,
} from '@/components/ui';
import { usePublicRecipe, useRecipeImageSources, useWorkspace, type RemoteError } from '@/data';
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
  isSaved: boolean;
  isPending: boolean;
  /** Shown from the saved copy only: taking it out of the saved ones leaves nothing to show. */
  fromDevice: boolean;
  back: { href: string; label: string };
  onLeaving: () => void;
}

/** The detail shows the picture large: ask for the full one when there is a connection. */
const FULL = { size: 'full' } as const;

function PublicRecipe({ recipe, isSaved, isPending, fromDevice, back, onLeaving }: FoundProps) {
  const { savedRecipes } = useWorkspace();
  const router = useRouter();
  const list = useMemo(() => [recipe], [recipe]);
  const image = useRecipeImageSources(list, FULL).get(recipe.uid) ?? null;
  const [isRemoving, setRemoving] = useState(false);
  const [isSaving, setSaving] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);

  const save = async () => {
    setSaveFailed(false);
    setSaving(true);
    try {
      await savedRecipes.save(recipe);
      showToast({ variant: 'success', message: 'Guardada en tus recetas' });
    } catch {
      setSaveFailed(true);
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
        {isSaved ? (
          <Badge tone="info" icon={<BookmarkCheck />}>
            Guardada
          </Badge>
        ) : null}
        {isPending ? (
          <Badge tone="warning" icon={<CloudUpload />}>
            Pendiente de sincronizar
          </Badge>
        ) : null}
        <span className="text-sm break-words text-fg-muted">
          {recipe.isOwner ? 'Receta tuya' : `De ${recipe.owner.username}`}
        </span>
      </div>

      <div className="mt-6 flex max-w-180 flex-col gap-6">
        {saveFailed ? (
          <Alert variant="error">
            No pudimos guardar la receta en este dispositivo. Inténtalo de nuevo.
          </Alert>
        ) : null}

        <RecipeContent recipe={recipe} image={image} />

        {recipe.isOwner ? null : (
          <div className="flex flex-col gap-2 sm:flex-row">
            {/* One button that changes its label, so focus stays put after saving. */}
            <Button
              variant={isSaved ? 'destructive-outline' : 'primary'}
              icon={
                isSaved ? (
                  <BookmarkX aria-hidden="true" size={20} />
                ) : (
                  <Bookmark aria-hidden="true" size={20} />
                )
              }
              isLoading={isSaving}
              loadingLabel="Guardando…"
              onPress={() => (isSaved ? setRemoving(true) : void save())}
              className="w-full sm:w-auto"
            >
              {isSaved ? 'Quitar de guardadas' : 'Guardar receta'}
            </Button>
          </div>
        )}
      </div>

      <ConfirmDialog
        isOpen={isRemoving}
        onOpenChange={setRemoving}
        title={`¿Quitar «${recipe.name}» de tus guardadas?`}
        confirmLabel="Quitar de guardadas"
        confirmingLabel="Quitando…"
        icon={<BookmarkX size={24} />}
        onConfirm={async () => {
          if (fromDevice) onLeaving();
          await savedRecipes.unsave(recipe.uid);
          showToast({ variant: 'success', message: 'Quitada de tus guardadas' });
          if (fromDevice) router.replace(back.href);
        }}
      >
        Ya no aparecerá en tus recetas ni en planes nuevos. La receta original no se elimina.
      </ConfirmDialog>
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
 * and nothing to edit; it can be saved and taken out of the saved ones. Both
 * are local-first: the change is written to the device and queued.
 */
export function PublicRecipeDetail({ uid, cameFromSearch }: PublicRecipeDetailProps) {
  const { savedRecipes } = useWorkspace();
  const router = useRouter();
  const lookup = usePublicRecipe(uid);
  const back = cameFromSearch
    ? { href: '/buscar/', label: 'Buscar' }
    : { href: '/recetas/', label: 'Recetas' };
  // Taken out of the saved ones from this screen while offline: it stays as it
  // was until the list takes over.
  const [leaving, setLeaving] = useState<FoundProps | null>(null);

  if (lookup.status === 'found') {
    const props: FoundProps = {
      recipe: lookup.recipe,
      isSaved: lookup.isSaved,
      isPending: lookup.isPending,
      fromDevice: lookup.fromDevice,
      back,
      onLeaving: () => undefined,
    };
    return <PublicRecipe {...props} onLeaving={() => setLeaving(props)} />;
  }
  if (leaving) return <PublicRecipe {...leaving} />;
  if (lookup.status === 'loading') return <RecipeLoading heading="Receta" back={back} />;

  if (lookup.status === 'offline') {
    return (
      <>
        <PageHeader title="Receta" back={back} />
        <EmptyState
          icon={<CloudOff aria-hidden="true" />}
          title="Esta receta no está en este dispositivo"
          action={<ButtonLink href="/recetas/">Ir a mis recetas</ButtonLink>}
        >
          Conéctate a internet para verla. Las recetas que guardas se pueden abrir sin conexión.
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
          lookup.isSaved ? (
            <Button
              variant="secondary"
              icon={<BookmarkX aria-hidden="true" size={20} />}
              onPress={() => {
                void savedRecipes.unsave(uid).then(() => {
                  showToast({ variant: 'success', message: 'Quitada de tus guardadas' });
                  router.replace('/recetas/');
                });
              }}
            >
              Quitar de guardadas
            </Button>
          ) : (
            <ButtonLink href={back.href}>
              {cameFromSearch ? 'Volver a Buscar' : 'Ver mis recetas'}
            </ButtonLink>
          )
        }
      >
        {lookup.name ? `«${lookup.name}» ya no se puede ver. ` : ''}
        Puede que se haya eliminado o que su autor la haya hecho privada.
      </EmptyState>
    </>
  );
}
