'use client';

import { Trash2, X } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Dialog as AriaDialog, Heading, Modal, ModalOverlay } from 'react-aria-components';
import { Alert } from './alert';
import { Button, IconButton } from './button';
import { cx } from './cx';

const OVERLAY =
  'fixed inset-0 z-(--z-scrim) flex items-end justify-center bg-scrim sm:items-center sm:p-6 ' +
  'transition-opacity duration-(--duration-base) data-entering:opacity-0 data-exiting:opacity-0';

// Bottom sheet below 640 px, centered card from there on (DESIGN_SYSTEM §5.14).
const MODAL_FRAME =
  'z-(--z-dialog) flex max-h-[85dvh] w-full flex-col rounded-t-xl border border-line bg-surface-raised shadow-lg ' +
  'sm:rounded-xl ';

const MODAL_MOTION =
  'transition-[opacity,translate,scale] duration-(--duration-slow) ease-out ' +
  'data-entering:translate-y-full data-exiting:translate-y-full ' +
  'sm:duration-(--duration-base) sm:data-entering:translate-y-0 sm:data-entering:scale-[0.96] ' +
  'sm:data-entering:opacity-0 sm:data-exiting:translate-y-0 sm:data-exiting:opacity-0';

const MODAL = `${MODAL_FRAME}sm:max-h-[min(640px,85dvh)] sm:max-w-120 ${MODAL_MOTION}`;
// Media (the recipe's video): as wide as the screen allows up to 880 px, a bit taller.
const MODAL_WIDE = `${MODAL_FRAME}sm:max-h-[90dvh] sm:max-w-220 ${MODAL_MOTION}`;

const ACTIONS = 'flex flex-col gap-2 sm:flex-row-reverse sm:justify-start';

export interface DialogProps {
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
  title: string;
  children: ReactNode;
  /** Buttons, primary first: stacked on phones, right-aligned from 640 px with the primary last. */
  actions?: ReactNode;
  /** Clicking outside closes it. Turn off while the dialog holds unsaved input. */
  isDismissable?: boolean;
  /** `wide`: for media such as a video player (880 px max. from 640 px; full width on phones). */
  size?: 'default' | 'wide';
}

/** General dialog: focus trapped inside, Escape closes, focus returns to the trigger. */
export function Dialog({
  isOpen,
  onOpenChange,
  title,
  children,
  actions,
  isDismissable = true,
  size = 'default',
}: DialogProps) {
  return (
    <ModalOverlay
      isOpen={isOpen}
      onOpenChange={onOpenChange}
      isDismissable={isDismissable}
      className={OVERLAY}
    >
      <Modal className={size === 'wide' ? MODAL_WIDE : MODAL}>
        <AriaDialog className="flex min-h-0 flex-col p-5 pb-[calc(1.25rem+var(--safe-bottom))] outline-none sm:p-6">
          <div className="flex items-start justify-between gap-3">
            <Heading slot="title" className="pt-2 font-display text-xl font-semibold text-fg">
              {title}
            </Heading>
            <IconButton
              slot="close"
              label="Cerrar"
              icon={<X aria-hidden="true" size={24} />}
              className="-mt-1 -mr-2"
            />
          </div>
          <div className="mt-3 min-h-0 flex-1 overflow-y-auto text-base text-fg">{children}</div>
          {actions ? <div className={cx('mt-6', ACTIONS)}>{actions}</div> : null}
        </AriaDialog>
      </Modal>
    </ModalOverlay>
  );
}

export interface ConfirmDialogProps {
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
  /** Question that names the object: "¿Eliminar el plan del 6 al 12 de septiembre?". */
  title: string;
  /** One or two sentences with the concrete consequence. */
  children: ReactNode;
  /** Verb + object: "Eliminar plan". Never "Aceptar" or "Sí". */
  confirmLabel: string;
  /** Shown while `onConfirm` runs: "Eliminando…". */
  confirmingLabel?: string;
  cancelLabel?: string;
  /** May be async. If it throws, the dialog stays open and shows `errorMessage`. */
  onConfirm: () => void | Promise<void>;
  errorMessage?: string;
  /** Decorative icon in the red circle (trash can by default). */
  icon?: ReactNode;
  /**
   * A safe way out offered next to the destructive one ("Sincronizar
   * primero"). The dialog stays open while it runs and afterwards: the caller
   * decides what the dialog says next.
   */
  alternative?: {
    label: string;
    /** Shown while `onAction` runs: "Sincronizando…". */
    pendingLabel?: string;
    onAction: () => void | Promise<void>;
  };
}

/**
 * Destructive confirmation (`role="alertdialog"`, DESIGN_SYSTEM §5.14):
 * "Cancelar" takes the initial focus, Escape cancels, clicking outside does
 * nothing, and the destructive button says exactly what will happen.
 */
export function ConfirmDialog({
  isOpen,
  onOpenChange,
  title,
  children,
  confirmLabel,
  confirmingLabel,
  cancelLabel = 'Cancelar',
  onConfirm,
  errorMessage = 'Algo salió mal de nuestro lado. Tus datos están a salvo; inténtalo de nuevo en un momento.',
  icon,
  alternative,
}: ConfirmDialogProps) {
  const [isConfirming, setConfirming] = useState(false);
  const [isTrying, setTrying] = useState(false);
  const [failed, setFailed] = useState(false);

  const handleOpenChange = (next: boolean) => {
    if (isConfirming || isTrying) return;
    if (!next) setFailed(false);
    onOpenChange(next);
  };

  const confirm = async () => {
    setFailed(false);
    setConfirming(true);
    try {
      await onConfirm();
      onOpenChange(false);
    } catch {
      setFailed(true);
    } finally {
      setConfirming(false);
    }
  };

  const tryAlternative = async () => {
    if (!alternative) return;
    setFailed(false);
    setTrying(true);
    try {
      await alternative.onAction();
    } catch {
      setFailed(true);
    } finally {
      setTrying(false);
    }
  };

  return (
    <ModalOverlay
      isOpen={isOpen}
      onOpenChange={handleOpenChange}
      isDismissable={false}
      isKeyboardDismissDisabled={isConfirming || isTrying}
      className={OVERLAY}
    >
      <Modal className={MODAL}>
        <AriaDialog
          role="alertdialog"
          className="flex min-h-0 flex-col overflow-y-auto p-5 pb-[calc(1.25rem+var(--safe-bottom))] outline-none sm:p-6"
        >
          <span
            aria-hidden="true"
            className="flex size-12 shrink-0 items-center justify-center rounded-full bg-danger-soft text-danger"
          >
            {icon ?? <Trash2 size={24} />}
          </span>
          <Heading slot="title" className="mt-4 font-display text-xl font-semibold text-fg">
            {title}
          </Heading>
          <div className="mt-2 text-base text-fg">{children}</div>
          {failed ? (
            <Alert variant="error" className="mt-4">
              {errorMessage}
            </Alert>
          ) : null}
          <div className={cx('mt-6', ACTIONS)}>
            <Button
              variant="destructive"
              onPress={() => void confirm()}
              isLoading={isConfirming}
              loadingLabel={confirmingLabel}
              isDisabled={isTrying}
              className="w-full sm:w-auto"
            >
              {confirmLabel}
            </Button>
            {alternative ? (
              <Button
                onPress={() => void tryAlternative()}
                isLoading={isTrying}
                loadingLabel={alternative.pendingLabel}
                isDisabled={isConfirming}
                className="w-full sm:w-auto"
              >
                {alternative.label}
              </Button>
            ) : null}
            {/* Destructive actions never get the initial focus. */}
            <Button
              variant="secondary"
              autoFocus
              isDisabled={isConfirming || isTrying}
              onPress={() => handleOpenChange(false)}
              className="w-full sm:w-auto"
            >
              {cancelLabel}
            </Button>
          </div>
        </AriaDialog>
      </Modal>
    </ModalOverlay>
  );
}
