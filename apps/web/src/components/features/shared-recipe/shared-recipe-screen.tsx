'use client';

import { MEAL_TYPE_SEED } from '@despensa/shared';
import type { SharedRecipe } from '@despensa/types';
import { BookOpen, Bookmark, CloudOff, Link2Off } from 'lucide-react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  Alert,
  Button,
  ButtonLink,
  EmptyState,
  Skeleton,
  SkeletonGroup,
  showToast,
} from '@/components/ui';
import {
  isApiError,
  isNetworkError,
  resolveMediaUrl,
  useNetwork,
  useSessionState,
  useSharedRecipe,
  useWorkspace,
} from '@/data';
import { remoteErrorText } from '../recipes/public-recipe-detail';
import { RecipeContentView } from '../recipes/recipe-content';
import { sharedRecipePath } from '../shell/session-gate';

/** Title of the page when the link no longer leads anywhere. */
export const SHARED_RECIPE_UNAVAILABLE_TITLE = 'Este enlace ya no está disponible';

/** Title of the page while there is no recipe to name it after. */
const PAGE_TITLE = 'Receta compartida';

/** «/recetas/ver/?id=…»: one of the user's recipes. */
function recipeHref(uid: string): string {
  return `/recetas/ver/?id=${uid}`;
}

/** Where a visitor goes to save the recipe: login, and back here afterwards. */
export function loginToSaveHref(token: string): string {
  return `/login/?next=${encodeURIComponent(sharedRecipePath(token))}`;
}

function Heading({ children }: { children: ReactNode }) {
  return (
    <h1 tabIndex={-1} className="mt-4 text-2xl break-words text-fg md:mt-8 md:text-3xl">
      {children}
    </h1>
  );
}

function saveFailureText(error: unknown): string {
  if (isNetworkError(error)) {
    return 'No pudimos guardar la receta: revisa tu conexión e inténtalo de nuevo.';
  }
  if (isApiError(error) && error.status === 404) {
    return 'Este enlace ya no está disponible: puede que quien compartió la receta haya dejado de compartirla.';
  }
  if (isApiError(error) && error.status === 422) return 'Esta receta ya es tuya.';
  return 'No pudimos guardar la receta. Inténtalo de nuevo en un momento.';
}

/** "Ver mi copia", once there is one. */
function CopyLink({ uid, autoFocus }: { uid: string; autoFocus: boolean }) {
  const link = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (autoFocus) link.current?.querySelector<HTMLElement>('a')?.focus();
  }, [autoFocus]);
  return (
    <div ref={link} className="flex flex-col gap-2">
      <p className="text-sm text-fg-muted">
        Ya tienes una copia en tus recetas. Puedes editarla sin cambiar esta receta.
      </p>
      <div className="flex flex-col gap-2 sm:flex-row">
        <ButtonLink
          href={recipeHref(uid)}
          icon={<BookOpen aria-hidden="true" size={20} />}
          className="w-full sm:w-auto"
        >
          Ver mi copia
        </ButtonLink>
      </div>
    </div>
  );
}

/** "Guardar en mis recetas" for a signed-in user: the server makes the copy. */
function SaveCopy({ token, initialCopyUid }: { token: string; initialCopyUid: string | null }) {
  const { recipeCopies } = useWorkspace();
  const { connected } = useNetwork();
  const [copyUid, setCopyUid] = useState(initialCopyUid);
  const [justSaved, setJustSaved] = useState(false);
  const [isSaving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    setError(null);
    setSaving(true);
    try {
      const copy = await recipeCopies.saveShared(token);
      setCopyUid(copy.uid);
      setJustSaved(true);
      showToast({ variant: 'success', message: 'Guardaste una copia en tus recetas' });
    } catch (cause) {
      setError(saveFailureText(cause));
    } finally {
      setSaving(false);
    }
  };

  if (copyUid) return <CopyLink uid={copyUid} autoFocus={justSaved} />;
  return (
    <div className="flex flex-col gap-2">
      {error ? <Alert variant="error">{error}</Alert> : null}
      {connected ? (
        <>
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
              Guardar en mis recetas
            </Button>
          </div>
        </>
      ) : (
        <p className="text-sm text-fg-muted">
          Conéctate a internet para guardar una copia de esta receta en tus recetas.
        </p>
      )}
    </div>
  );
}

/** "Guardar en mis recetas" for a visitor: an account is needed first. */
function SignInToSave({ token }: { token: string }) {
  const router = useRouter();
  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm text-fg-muted">
        Para guardar una copia en tus recetas necesitas una cuenta de Despensa. Puedes iniciar
        sesión o crear una; después vuelves a esta receta.
      </p>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Button
          icon={<Bookmark aria-hidden="true" size={20} />}
          onPress={() => router.push(loginToSaveHref(token))}
          className="w-full sm:w-auto"
        >
          Guardar en mis recetas
        </Button>
      </div>
    </div>
  );
}

function FoundRecipe({
  token,
  shared,
  signedIn,
}: {
  token: string;
  shared: SharedRecipe;
  signedIn: boolean;
}) {
  const { recipe } = shared;
  return (
    <>
      <Heading>{recipe.name}</Heading>
      <p data-shared-owner className="mt-1 text-base break-words text-fg">
        Receta de @{shared.ownerName}
      </p>

      <div className="mt-6 flex max-w-180 flex-col gap-6">
        {shared.isOwner ? (
          <Alert
            variant="info"
            announce="none"
            actions={
              <ButtonLink href={recipeHref(recipe.uid)} variant="secondary" size="sm">
                Ir a mi receta
              </ButtonLink>
            }
          >
            Esta es tu receta. Así la ven las personas con quienes la compartiste, sin dónde comprar
            cada ingrediente.
          </Alert>
        ) : signedIn ? (
          <SaveCopy token={token} initialCopyUid={shared.copyUid} />
        ) : (
          <SignInToSave token={token} />
        )}

        <RecipeContentView
          recipe={recipe}
          image={recipe.image ? resolveMediaUrl(recipe.image.url) : null}
          mealTypes={MEAL_TYPE_SEED}
        />
      </div>
    </>
  );
}

function SharedRecipeView({ token, signedIn }: { token: string; signedIn: boolean | null }) {
  const lookup = useSharedRecipe(token, signedIn);

  if (lookup.status === 'found') {
    return <FoundRecipe token={token} shared={lookup.shared} signedIn={signedIn === true} />;
  }

  if (lookup.status === 'unavailable') {
    return (
      <>
        <Heading>{SHARED_RECIPE_UNAVAILABLE_TITLE}</Heading>
        <EmptyState
          icon={<Link2Off aria-hidden="true" />}
          title="No encontramos esta receta"
          action={<ButtonLink href="/">Ir a Despensa</ButtonLink>}
        >
          Puede que quien la compartió haya dejado de compartirla o la haya eliminado, o que el
          enlace esté incompleto.
        </EmptyState>
      </>
    );
  }

  if (lookup.status === 'offline') {
    return (
      <>
        <Heading>{PAGE_TITLE}</Heading>
        <EmptyState
          icon={<CloudOff aria-hidden="true" />}
          title="Sin conexión"
          action={
            <Button variant="secondary" onPress={lookup.retry}>
              Reintentar
            </Button>
          }
        >
          La receta compartida se lee de internet. Conéctate para verla.
        </EmptyState>
      </>
    );
  }

  if (lookup.status === 'error') {
    return (
      <>
        <Heading>{PAGE_TITLE}</Heading>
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
      <Heading>{PAGE_TITLE}</Heading>
      <SkeletonGroup label="Cargando receta compartida…" className="mt-6 flex flex-col gap-3">
        <Skeleton className="aspect-4/3 w-full max-w-180 rounded-lg md:aspect-video" />
        {Array.from({ length: 4 }, (_, index) => (
          <Skeleton key={index} className="h-11 w-full max-w-180 rounded-md" />
        ))}
      </SkeletonGroup>
    </>
  );
}

/**
 * `/receta-compartida/?t=<token>` (TASKS P.2): a recipe someone shared by
 * link. Anyone sees it, with or without an account; saving a copy in one's
 * own recipes needs one (a visitor goes to login and comes back here).
 */
export function SharedRecipeScreen() {
  const params = useSearchParams();
  const token = params.get('t') ?? '';
  const session = useSessionState();
  const signedIn = session.status === 'ready' ? true : session.status === 'guest' ? false : null;
  return <SharedRecipeView key={token} token={token} signedIn={signedIn} />;
}
