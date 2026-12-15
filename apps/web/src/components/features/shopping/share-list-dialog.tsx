'use client';

import { Copy, Link2, Link2Off, MessageCircle, Share2 } from 'lucide-react';
import { useState } from 'react';
import {
  Alert,
  Button,
  ConfirmDialog,
  Dialog,
  TextField,
  buttonStyles,
  showToast,
  useAnnouncer,
} from '@/components/ui';
import {
  ListNotSyncedError,
  isNetworkError,
  sharedListUrl,
  useSyncStatus,
  useWorkspace,
  type LocalShoppingList,
} from '@/data';
import { planDatesText } from './shopping-text';

export const SHARE_DIALOG_TITLE = 'Compartir lista de compras';

/** The message WhatsApp opens with: plan, dates, the link and that an account is needed. */
export function shareMessage(planName: string, dates: string, url: string): string {
  return (
    `Te comparto la lista de compras «${planName}» (${dates}) para que la completemos juntos. ` +
    `Ábrela con tu cuenta de Despensa: ${url}`
  );
}

/** `https://wa.me/?text=…`: WhatsApp chooses the chat, the text is already written. */
export function whatsAppUrl(message: string): string {
  return `https://wa.me/?text=${encodeURIComponent(message)}`;
}

/** «Compartida con: @ana y @luis». */
export function membersText(usernames: readonly string[]): string {
  const names = usernames.map((name) => `@${name}`);
  if (names.length <= 1) return `Compartida con: ${names.join('')}`;
  return `Compartida con: ${names.slice(0, -1).join(', ')} y ${names.at(-1)}`;
}

function failureText(error: unknown): string {
  if (error instanceof ListNotSyncedError) {
    return 'La lista todavía no llega al servidor. Espera a que termine de sincronizar e inténtalo de nuevo.';
  }
  if (isNetworkError(error)) return 'No pudimos conectar. Revisa tu conexión e inténtalo de nuevo.';
  return 'Algo salió mal de nuestro lado. Inténtalo de nuevo en un momento.';
}

export interface ShareListDialogProps {
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
  list: LocalShoppingList;
  plan: { name: string; startDate: string; endDate: string };
}

/**
 * "Compartir lista" (USER_FLOWS §6): creates the link of the list, sends it
 * by WhatsApp, the system share sheet or the clipboard, shows who joined, and
 * stops sharing it. Every action needs a connection.
 */
export function ShareListDialog({ isOpen, onOpenChange, list, plan }: ShareListDialogProps) {
  const { listSharing } = useWorkspace();
  const { online } = useSyncStatus();
  const { announce, region } = useAnnouncer();
  const [isCreating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmingStop, setConfirmingStop] = useState(false);

  const share = list.share ?? null;
  const url = share ? sharedListUrl(window.location.origin, share.token) : null;
  const dates = planDatesText(plan.startDate, plan.endDate);
  const message = url ? shareMessage(plan.name, dates, url) : '';
  const canUseShareSheet =
    typeof navigator !== 'undefined' && typeof navigator.share === 'function';
  const members = share?.members.map((member) => member.username) ?? [];

  const create = async () => {
    setError(null);
    setCreating(true);
    try {
      await listSharing.share(list);
      announce('Enlace creado');
    } catch (cause) {
      setError(failureText(cause));
    } finally {
      setCreating(false);
    }
  };

  const copy = async () => {
    if (!url) return;
    setError(null);
    try {
      await navigator.clipboard.writeText(url);
      announce('Enlace copiado');
      showToast({ variant: 'success', message: 'Enlace copiado' });
    } catch {
      setError('No pudimos copiar el enlace. Selecciónalo en el campo y cópialo.');
    }
  };

  const openShareSheet = async () => {
    if (!url) return;
    try {
      await navigator.share({ title: `Lista de compras: ${plan.name}`, text: message, url });
    } catch {
      // Closing the share sheet rejects too: nothing to tell.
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
        title={SHARE_DIALOG_TITLE}
      >
        <div className="flex flex-col gap-4">
          {region}
          <p className="text-base text-fg">
            Quien abra el enlace con su cuenta podrá ver la lista y marcar productos. Necesita una
            cuenta de Despensa: si no la tiene, podrá crearla al abrirlo.
          </p>

          {error ? <Alert variant="error">{error}</Alert> : null}
          {!online ? (
            <Alert variant="warning" announce="none">
              Sin conexión. Para compartir la lista o dejar de compartirla necesitas internet.
            </Alert>
          ) : null}

          {share && url ? (
            <>
              <TextField label="Enlace de la lista" value={url} isReadOnly type="url" />
              <div className="flex flex-col gap-2">
                <a
                  href={whatsAppUrl(message)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={buttonStyles({ variant: 'primary', className: 'w-full' })}
                >
                  <MessageCircle aria-hidden="true" size={20} />
                  <span>Compartir por WhatsApp</span>
                  <span className="sr-only">, se abre en otra pestaña</span>
                </a>
                {canUseShareSheet ? (
                  <Button
                    variant="secondary"
                    icon={<Share2 aria-hidden="true" size={20} />}
                    onPress={() => void openShareSheet()}
                    className="w-full"
                  >
                    Compartir…
                  </Button>
                ) : null}
                <Button
                  variant="secondary"
                  icon={<Copy aria-hidden="true" size={20} />}
                  onPress={() => void copy()}
                  className="w-full"
                >
                  Copiar enlace
                </Button>
              </div>
              <p className="text-sm text-fg-muted">
                {members.length > 0 ? membersText(members) : 'Todavía nadie ha abierto el enlace.'}
              </p>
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
            <div>
              <Button
                icon={<Link2 aria-hidden="true" size={20} />}
                isDisabled={!online}
                isLoading={isCreating}
                loadingLabel="Creando enlace…"
                onPress={() => void create()}
                className="w-full sm:w-auto"
              >
                Crear enlace
              </Button>
            </div>
          )}
        </div>
      </Dialog>

      <ConfirmDialog
        isOpen={confirmingStop}
        onOpenChange={setConfirmingStop}
        title={`¿Dejar de compartir «${plan.name}»?`}
        confirmLabel="Dejar de compartir"
        confirmingLabel="Dejando de compartir…"
        icon={<Link2Off size={24} />}
        errorMessage="No pudimos dejar de compartir la lista. Revisa tu conexión e inténtalo de nuevo."
        onConfirm={async () => {
          await listSharing.unshare(list);
          announce('Dejaste de compartir la lista');
          showToast({ variant: 'success', message: 'Dejaste de compartir la lista' });
        }}
      >
        El enlace dejará de funcionar y quienes se unieron ya no verán la lista. Puedes crear un
        enlace nuevo cuando quieras.
      </ConfirmDialog>
    </>
  );
}
