'use client';

import { CircleAlert, CircleCheck, Info, TriangleAlert, X } from 'lucide-react';
import { useEffect } from 'react';
import {
  Button as AriaButton,
  Text,
  UNSTABLE_Toast as AriaToast,
  UNSTABLE_ToastContent as ToastContent,
  UNSTABLE_ToastQueue as ToastQueue,
  UNSTABLE_ToastRegion as AriaToastRegion,
} from 'react-aria-components';
import { cx } from './cx';

export type ToastVariant = 'success' | 'info' | 'warning' | 'error';

export interface ToastMessage {
  variant: ToastVariant;
  /** Two lines at most. */
  message: string;
  /** Optional text button: "Deshacer", "Actualizar". */
  action?: { label: string; onAction: () => void };
}

export interface ShowToastOptions {
  /** Keeps the toast until the user closes it or uses its action. */
  persistent?: boolean;
}

// React Aria's toast API is still exported as UNSTABLE_ in 1.23; it is wrapped
// here so the rest of the app does not depend on that name.
const queue = new ToastQueue<ToastMessage>({ maxVisibleToasts: 3 });

const ICONS = { success: CircleCheck, info: Info, warning: TriangleAlert, error: CircleAlert };
const ICON_COLORS: Record<ToastVariant, string> = {
  success: 'text-brand-300',
  info: 'text-info-300',
  warning: 'text-warning-300',
  error: 'text-danger-300',
};

/**
 * Confirms something that already happened (DESIGN_SYSTEM §5.15). Not for form
 * validation, and never the only place an important error is shown.
 * Returns a function that closes the toast.
 */
export function showToast(toast: ToastMessage, options: ShowToastOptions = {}): () => void {
  // Errors stay until dismissed; warnings and toasts with an action get 8 s.
  const timeout =
    options.persistent || toast.variant === 'error'
      ? undefined
      : toast.variant === 'warning' || toast.action
        ? 8000
        : 5000;
  const key = queue.add(toast, { timeout });
  return () => queue.close(key);
}

const REGION_ATTRIBUTE = 'data-toast-region';
const FOCUS_GAP = 8;

/**
 * A toast never sits on top of the element that has the focus (WCAG 2.4.11,
 * DESIGN_SYSTEM §7.1): when they would overlap, the region moves up just
 * enough to clear it, and goes back when focus moves on.
 */
function useKeepFocusVisible(): void {
  useEffect(() => {
    let frame = 0;
    let observed: HTMLElement | null = null;
    // The region only exists while there are toasts, and a toast gets its size
    // a render after the queue changes: measure again whenever it resizes.
    const resizeObserver =
      typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => schedule());

    const reposition = () => {
      const region = document.querySelector<HTMLElement>(`[${REGION_ATTRIBUTE}]`);
      if (region !== observed) {
        resizeObserver?.disconnect();
        if (region) resizeObserver?.observe(region);
        observed = region;
      }
      if (!region) return;
      region.style.translate = '';

      const focused = document.activeElement;
      if (
        !(focused instanceof HTMLElement) ||
        focused === document.body ||
        region.contains(focused)
      )
        return;

      const toast = region.getBoundingClientRect();
      // Inside a dialog, clear the whole dialog (its buttons sit where the
      // toast would be); if that does not fit, clear at least the focused control.
      const dialog = focused.closest<HTMLElement>('[role="dialog"], [role="alertdialog"]');
      for (const element of dialog ? [dialog, focused] : [focused]) {
        const target = element.getBoundingClientRect();
        const overlaps =
          toast.left < target.right &&
          toast.right > target.left &&
          toast.top < target.bottom &&
          toast.bottom > target.top;
        if (!overlaps) return;

        const shift = toast.bottom - target.top + FOCUS_GAP;
        // Only if the toast still fits on screen above the element.
        if (toast.top - shift >= FOCUS_GAP) {
          region.style.translate = `0 -${shift}px`;
          return;
        }
      }
    };

    function schedule(): void {
      cancelAnimationFrame(frame);
      // Two frames: React has to commit the queue change before measuring.
      frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(reposition);
      });
    }

    const unsubscribe = queue.subscribe(schedule);
    document.addEventListener('focusin', schedule);
    // Dialogs slide in after taking focus: measure again once they settle.
    document.addEventListener('transitionend', schedule);
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    return () => {
      cancelAnimationFrame(frame);
      resizeObserver?.disconnect();
      unsubscribe();
      document.removeEventListener('focusin', schedule);
      document.removeEventListener('transitionend', schedule);
      window.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
    };
  }, []);
}

/** Mounted once, in the root layout. F6 moves focus to it (React Aria). */
export function ToastRegion() {
  useKeepFocusVisible();
  return (
    <AriaToastRegion
      queue={queue}
      aria-label="Avisos"
      data-focus-inverse=""
      data-print-hidden=""
      data-toast-region=""
      className={cx(
        'fixed z-(--z-toast) flex flex-col-reverse gap-2 outline-none',
        // Phones: centered above the bottom bar. From 768 px: bottom right.
        'inset-x-4 bottom-[calc(var(--nav-bottom-height)+var(--safe-bottom)+12px)]',
        'md:inset-x-auto md:right-6 md:bottom-6 md:w-105 md:max-w-[calc(100vw-3rem)]',
      )}
    >
      {({ toast }) => {
        const { variant, message, action } = toast.content;
        const Icon = ICONS[variant];
        return (
          <AriaToast
            toast={toast}
            // Roles and announcements are React Aria's (alertdialog + alert content);
            // its Toast does not accept a role override in 1.23.
            className="flex min-h-13 items-center gap-3 rounded-md bg-surface-inverse py-1 pr-1 pl-4 text-sm text-fg-inverse shadow-md"
          >
            <Icon aria-hidden="true" size={20} className={cx('shrink-0', ICON_COLORS[variant])} />
            <ToastContent className="min-w-0 flex-1 py-2">
              <Text slot="title">{message}</Text>
            </ToastContent>
            {action ? (
              <AriaButton
                onPress={() => {
                  action.onAction();
                  queue.close(toast.key);
                }}
                className="min-h-11 cursor-pointer rounded-md px-3 font-semibold text-warning-300 data-hovered:underline"
              >
                {action.label}
              </AriaButton>
            ) : null}
            <AriaButton
              slot="close"
              aria-label="Cerrar aviso"
              className="inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-md text-fg-inverse data-hovered:bg-white/10"
            >
              <X aria-hidden="true" size={20} />
            </AriaButton>
          </AriaToast>
        );
      }}
    </AriaToastRegion>
  );
}
