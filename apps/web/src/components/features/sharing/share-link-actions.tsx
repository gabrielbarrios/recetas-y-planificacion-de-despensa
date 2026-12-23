'use client';

import { Copy, MessageCircle, Share2 } from 'lucide-react';
import { Button, TextField, buttonStyles, showToast } from '@/components/ui';

/** `https://wa.me/?text=…`: WhatsApp chooses the chat, the text is already written. */
export function whatsAppUrl(message: string): string {
  return `https://wa.me/?text=${encodeURIComponent(message)}`;
}

export interface ShareLinkActionsProps {
  url: string;
  /** Label of the read-only field with the link («Enlace de la lista»). */
  fieldLabel: string;
  /** Text WhatsApp and the system share sheet open with; it carries the link. */
  message: string;
  /** Title for the system share sheet. */
  sheetTitle: string;
  /** Says in words what just happened (the dialog's live region). */
  announce: (message: string) => void;
  /** The clipboard refused: the dialog tells how to copy it by hand. */
  onCopyFailed: () => void;
}

/**
 * The ways to hand over a shared link, the same for lists and recipes: the
 * link itself, WhatsApp, the system share sheet when there is one, and the
 * clipboard.
 */
export function ShareLinkActions({
  url,
  fieldLabel,
  message,
  sheetTitle,
  announce,
  onCopyFailed,
}: ShareLinkActionsProps) {
  const canUseShareSheet =
    typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      announce('Enlace copiado');
      showToast({ variant: 'success', message: 'Enlace copiado' });
    } catch {
      onCopyFailed();
    }
  };

  const openShareSheet = async () => {
    try {
      await navigator.share({ title: sheetTitle, text: message, url });
    } catch {
      // Closing the share sheet rejects too: nothing to tell.
    }
  };

  return (
    <>
      <TextField label={fieldLabel} value={url} isReadOnly type="url" />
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
    </>
  );
}
