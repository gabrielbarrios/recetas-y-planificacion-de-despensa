'use client';

import { VISIBILITY_LABELS } from '@despensa/shared';
import { CloudUpload, Globe, Link2, Lock, Pencil, Share2, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useMemo, useState } from 'react';
import { Alert, Badge, Button, ButtonLink, ConfirmDialog, showToast } from '@/components/ui';
import {
  useRecipe,
  useRecipeImageSources,
  useStores,
  useSyncProblems,
  useSyncStatus,
  useWorkspace,
  type LocalRecipe,
} from '@/data';
import { PageHeader } from '../shell/page-header';
import { PublicRecipeDetail } from './public-recipe-detail';
import { copiedFromText } from './recipe-card';
import { RecipeContent } from './recipe-content';
import { RecipeLoading, RecipeNotFound } from './recipe-states';
import { ShareRecipeDialog } from './share-recipe-dialog';

interface RecipeDetailProps {
  recipe: LocalRecipe;
  /** The recipe is about to be deleted: keep showing it until the screen changes. */
  onLeaving: (leaving: boolean) => void;
}

/** The detail shows the picture large: ask for the full one when there is a connection. */
const FULL = { size: 'full' } as const;

function RecipeDetail({ recipe, onLeaving }: RecipeDetailProps) {
  const { recipes } = useWorkspace();
  const { online } = useSyncStatus();
  const router = useRouter();
  const stores = useStores();
  const problems = useSyncProblems();
  const list = useMemo(() => [recipe], [recipe]);
  const image = useRecipeImageSources(list, FULL).get(recipe.uid) ?? null;
  const [isDeleting, setDeleting] = useState(false);
  const [isSharing, setSharing] = useState(false);

  // A deleted store no longer counts as the place to buy (API_SPECIFICATION §5).
  // Its current name wins over the copy kept inside the recipe (it may have been renamed).
  const liveStores = new Map(stores?.map((store) => [store.uid, store.name]));
  const rejected = problems?.find(
    (problem) => problem.entity === 'recipe' && problem.uid === recipe.uid,
  );

  return (
    <>
      <PageHeader title={recipe.name} back={{ href: '/recetas/', label: 'Recetas' }} />

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Badge
          tone={recipe.visibility === 'public' ? 'brand' : 'neutral'}
          icon={recipe.visibility === 'public' ? <Globe /> : <Lock />}
        >
          {VISIBILITY_LABELS[recipe.visibility]}
        </Badge>
        {recipe.syncState === 'pending' ? (
          <Badge tone="warning" icon={<CloudUpload />}>
            Pendiente de sincronizar
          </Badge>
        ) : null}
        {recipe.isOwner && recipe.share ? (
          <Badge tone="info" icon={<Link2 />}>
            Compartida por enlace
          </Badge>
        ) : null}
        {recipe.isOwner ? null : (
          <span className="text-sm text-fg-muted">De {recipe.owner.username}</span>
        )}
        {recipe.copiedFrom ? (
          <span className="text-sm break-words text-fg-muted">
            {copiedFromText(recipe.copiedFrom.authorName)}
          </span>
        ) : null}
        {recipe.copiedFrom && online ? (
          // The original may have been deleted or made private since: its page says so.
          <Link
            href={`/recetas/ver/?id=${recipe.copiedFrom.recipeUid}`}
            className="inline-flex min-h-11 items-center rounded-sm text-sm font-medium text-link underline underline-offset-[3px] hover:decoration-2 sm:min-h-6"
          >
            Ver receta original
          </Link>
        ) : null}
      </div>

      <div className="mt-6 flex max-w-180 flex-col gap-6">
        {rejected ? (
          <Alert
            variant="warning"
            announce="none"
            title={
              rejected.status === 'conflict'
                ? 'Esta receta cambió en otro dispositivo'
                : 'No pudimos enviar esta receta'
            }
            actions={
              rejected.status === 'conflict' ? (
                <ButtonLink href="/cuenta/conflictos/" variant="secondary" size="sm">
                  Revisar conflicto
                </ButtonLink>
              ) : recipe.isOwner ? (
                <ButtonLink
                  href={`/recetas/editar/?id=${recipe.uid}`}
                  variant="secondary"
                  size="sm"
                >
                  Corregir receta
                </ButtonLink>
              ) : undefined
            }
          >
            {rejected.status === 'conflict'
              ? 'Tu versión sigue guardada en este dispositivo y no se ha sobrescrito nada. Compara las dos versiones y elige cuál conservar.'
              : `${rejected.message ? `${rejected.message} ` : ''}Tu versión sigue guardada en este dispositivo.`}
          </Alert>
        ) : null}

        <RecipeContent
          recipe={recipe}
          image={image}
          storeOf={(item) =>
            item.storeUid === null
              ? null
              : stores === undefined
                ? item.storeName
                : (liveStores.get(item.storeUid) ?? null)
          }
        />

        {recipe.isOwner ? (
          <div className="flex flex-col gap-2 sm:flex-row">
            <ButtonLink
              href={`/recetas/editar/?id=${recipe.uid}`}
              icon={<Pencil aria-hidden="true" size={20} />}
              className="w-full sm:w-auto"
            >
              Editar
            </ButtonLink>
            <Button
              variant="secondary"
              icon={<Share2 aria-hidden="true" size={20} />}
              onPress={() => setSharing(true)}
              className="w-full sm:w-auto"
            >
              Compartir receta
            </Button>
            <Button
              variant="destructive-outline"
              icon={<Trash2 aria-hidden="true" size={20} />}
              onPress={() => setDeleting(true)}
              className="w-full sm:w-auto"
            >
              Eliminar
            </Button>
          </div>
        ) : null}
      </div>

      {recipe.isOwner ? (
        <ShareRecipeDialog isOpen={isSharing} onOpenChange={setSharing} recipe={recipe} />
      ) : null}

      <ConfirmDialog
        isOpen={isDeleting}
        onOpenChange={setDeleting}
        title={`¿Eliminar «${recipe.name}»?`}
        confirmLabel="Eliminar receta"
        confirmingLabel="Eliminando…"
        onConfirm={async () => {
          onLeaving(true);
          try {
            await recipes.remove(recipe.uid);
          } catch (error) {
            onLeaving(false);
            throw error;
          }
          showToast({ variant: 'success', message: 'Receta eliminada' });
          router.replace('/recetas/');
        }}
      >
        Se borrará de tu recetario y dejará de aparecer en Buscar. Los planes que ya la usan la
        mostrarán como no disponible.
      </ConfirmDialog>
    </>
  );
}

/**
 * /recetas/ver/?id=<uid> (USER_FLOWS §4 and §7, TASKS 2.18 and 3.7). One of
 * the user's recipes (copies of other people's included) is read from the
 * device; anything else is a recipe of somebody else, asked to the API.
 * `from=buscar` only decides where "back" leads.
 */
export function RecipeDetailScreen() {
  const params = useSearchParams();
  const uid = params.get('id');
  const cameFromSearch = params.get('from') === 'buscar';
  const lookup = useRecipe(uid);
  const [leaving, setLeaving] = useState<LocalRecipe | null>(null);

  if (lookup.status === 'found') {
    const { recipe } = lookup;
    return (
      <RecipeDetail recipe={recipe} onLeaving={(value) => setLeaving(value ? recipe : null)} />
    );
  }
  // Deleted from this screen: it stays as it was until the list takes over.
  if (leaving && leaving.uid === uid) {
    return <RecipeDetail recipe={leaving} onLeaving={() => undefined} />;
  }
  if (lookup.status === 'loading') return <RecipeLoading heading="Receta" />;
  if (!uid) return <RecipeNotFound />;
  return <PublicRecipeDetail key={uid} uid={uid} cameFromSearch={cameFromSearch} />;
}
