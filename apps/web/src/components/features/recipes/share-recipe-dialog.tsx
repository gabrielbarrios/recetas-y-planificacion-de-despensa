'use client';

import { Link2, Link2Off } from 'lucide-react';
import { useState } from 'react';
import { Alert, Button, ConfirmDialog, Dialog, showToast, useAnnouncer } from '@/components/ui';
import {
  RecipeNotSyncedError,
  isNetworkError,
  sharedRecipeUrl,
  useSyncStatus,
  useWorkspace,
  type LocalRecipe,
} from '@/data';
import { ShareLinkActions } from '../sharing/share-link-actions';

export const SHARE_RECIPE_DIALOG_TITLE = 'Compartir receta';

const NOT_SYNCED_TEXT =
  'La receta todavía no llega al servidor. Espera a que termine de sincronizar e inténtalo de nuevo.';

/** The message WhatsApp opens with: the recipe and the link. */
export function shareRecipeMessage(recipeName: string, url: string): string {
  return `Te comparto la receta «${recipeName}» de Despensa: ${url}`;
}

function failureText(error: unknown): string {
  if (error instanceof RecipeNotSyncedError) return NOT_SYNCED_TEXT;
  if (isNetworkError(error)) return 'No pudimos conectar. Revisa tu conexión e inténtalo de nuevo.';
  return 'Algo salió mal de nuestro lado. Inténtalo de nuevo en un momento.';
}

export interface ShareRecipeDialogProps {
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
  recipe: LocalRecipe;
}

/**
 * "Compartir receta" (TASKS P.2): creates the link of one of the user's
 * recipes (private ones too), sends it by WhatsApp, the system share sheet or
 * the clipboard, and stops sharing it. Anyone with the link sees the recipe
 * without an account. Every action needs a connection.
 */
export function ShareRecipeDialog({ isOpen, onOpenChange, recipe }: ShareRecipeDialogProps) {
  const { recipeSharing } = useWorkspace();
  const { online } = useSyncStatus();
  const { announce, region } = useAnnouncer();
  const [isCreating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmingStop, setConfirmingStop] = useState(false);

  const share = recipe.share ?? null;
  const url = share ? sharedRecipeUrl(window.location.origin, share.token) : null;
  const notSynced = recipe.version === 0;

  const create = async () => {
    setError(null);
    setCreating(true);
    try {
      await recipeSharing.share(recipe);
      announce('Enlace creado');
    } catch (cause) {
      setError(failureText(cause));
    } finally {
      setCreating(false);
    }
  };

  return (
    <>
      <Dialog
        isOpen={isOpen}
        onOpenChange={(open) => {
          if (!open) setError(null);
          onOpenChange(open);
        }}
        title={SHARE_RECIPE_DIALOG_TITLE}
      >
        <div className="flex flex-col gap-4">
          {region}
          <p className="text-base text-fg">
            Quien abra el enlace podrá ver la receta sin tener cuenta. Para guardar una copia en sus
            recetas necesitará una cuenta de Despensa.
          </p>
          {recipe.visibility === 'private' ? (
            <p data-share-private-note className="text-sm text-fg-muted">
              Esta receta es privada: solo la verán las personas que tengan el enlace. No aparecerá
              en Buscar.
            </p>
          ) : null}

          {error ? <Alert variant="error">{error}</Alert> : null}
          {!online ? (
            <Alert variant="warning" announce="none">
              Sin conexión. Para compartir la receta o dejar de compartirla necesitas internet.
            </Alert>
          ) : null}

          {share && url ? (
            <>
              <ShareLinkActions
                url={url}
                fieldLabel="Enlace de la receta"
                message={shareRecipeMessage(recipe.name, url)}
                sheetTitle={`Receta: ${recipe.name}`}
                announce={announce}
                onCopyFailed={() =>
                  setError('No pudimos copiar el enlace. Selecciónalo en el campo y cópialo.')
                }
              />
              <div>
                <Button
                  variant="destructive-outline"
                  icon={<Link2Off aria-hidden="true" size={20} />}
                  isDisabled={!online}
                  onPress={() => setConfirmingStop(true)}
                  className="w-full sm:w-auto"
                >
                  Dejar de compartir
                </Button>
              </div>
            </>
          ) : (
            <>
              {notSynced && !error ? (
                <Alert variant="info" announce="none">
                  {NOT_SYNCED_TEXT}
                </Alert>
              ) : null}
              <div>
                <Button
                  icon={<Link2 aria-hidden="true" size={20} />}
                  isDisabled={!online || notSynced}
                  isLoading={isCreating}
                  loadingLabel="Creando enlace…"
                  onPress={() => void create()}
                  className="w-full sm:w-auto"
                >
                  Crear enlace
                </Button>
              </div>
            </>
          )}
        </div>
      </Dialog>

      <ConfirmDialog
        isOpen={confirmingStop}
        onOpenChange={setConfirmingStop}
        title={`¿Dejar de compartir «${recipe.name}»?`}
        confirmLabel="Dejar de compartir"
        confirmingLabel="Dejando de compartir…"
        icon={<Link2Off size={24} />}
        errorMessage="No pudimos dejar de compartir la receta. Revisa tu conexión e inténtalo de nuevo."
        onConfirm={async () => {
          await recipeSharing.unshare(recipe);
          announce('Dejaste de compartir la receta');
          showToast({ variant: 'success', message: 'Dejaste de compartir la receta' });
        }}
      >
        El enlace dejará de funcionar para todas las personas que lo tengan. Las copias que ya
        guardaron no cambian. Puedes crear un enlace nuevo cuando quieras.
      </ConfirmDialog>
    </>
  );
}
