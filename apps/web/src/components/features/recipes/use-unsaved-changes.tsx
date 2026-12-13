'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Button, Dialog } from '@/components/ui';

export interface UnsavedChangesGuard {
  /** Leaves for `href`, asking first when there are unsaved changes. */
  leave: (href: string) => void;
  /** Leaves without asking (after saving). */
  leaveNow: (href: string, options?: { replace?: boolean }) => void;
  /** Render it once inside the form. */
  dialog: ReactNode;
}

const SENTINEL = 'despensaUnsavedGuard';

/**
 * Asks before losing what was typed (USER_FLOWS §4, DESIGN_SYSTEM §8.4):
 * closing or reloading the tab (the browser's own question), following a link
 * of the app, and the back button.
 *
 * The back button cannot be cancelled, so while there are changes an extra
 * history entry sits on top of the form: going back lands on the form again,
 * where the question is asked.
 */
export function useUnsavedChangesGuard(hasChanges: boolean): UnsavedChangesGuard {
  const router = useRouter();
  const [pending, setPending] = useState<{ kind: 'href'; href: string } | { kind: 'back' } | null>(
    null,
  );
  const dirty = useRef(hasChanges);
  const hasSentinel = useRef(false);
  /** A back navigation started by the guard itself. */
  const expectedPop = useRef<(() => void) | null>(null);

  useEffect(() => {
    dirty.current = hasChanges;
    if (hasChanges && !hasSentinel.current) {
      window.history.pushState(
        { ...(window.history.state as object | null), [SENTINEL]: true },
        '',
      );
      hasSentinel.current = true;
    }
  }, [hasChanges]);

  useEffect(() => {
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (!dirty.current) return;
      event.preventDefault();
      // Chrome still needs this to show its dialog.
      event.returnValue = '';
    };

    const onClick = (event: MouseEvent) => {
      if (!dirty.current || event.defaultPrevented) return;
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
        return;
      }
      const anchor = (event.target as Element | null)?.closest?.('a[href]');
      if (!(anchor instanceof HTMLAnchorElement)) return;
      if (anchor.target && anchor.target !== '_self') return;
      if (anchor.hasAttribute('download')) return;
      const url = new URL(anchor.href, window.location.href);
      if (url.origin !== window.location.origin) return;
      // Links inside the page (the error summary) are not navigation.
      if (url.pathname === window.location.pathname && url.search === window.location.search) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      setPending({ kind: 'href', href: `${url.pathname}${url.search}${url.hash}` });
    };

    const onPopState = () => {
      if (expectedPop.current) {
        const done = expectedPop.current;
        expectedPop.current = null;
        done();
        return;
      }
      if (!hasSentinel.current) return;
      // The user went back: the extra entry is gone and the form is still here.
      hasSentinel.current = false;
      if (dirty.current) {
        window.history.pushState(
          { ...(window.history.state as object | null), [SENTINEL]: true },
          '',
        );
        hasSentinel.current = true;
        setPending({ kind: 'back' });
      } else {
        // Nothing to lose: finish the back navigation the user asked for.
        window.history.back();
      }
    };

    window.addEventListener('beforeunload', onBeforeUnload);
    // Capture: before the router's own handler on the link.
    document.addEventListener('click', onClick, true);
    window.addEventListener('popstate', onPopState);
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload);
      document.removeEventListener('click', onClick, true);
      window.removeEventListener('popstate', onPopState);
    };
  }, []);

  /** Removes the extra history entry, then runs `then`. */
  const dropSentinel = useCallback((then: () => void) => {
    if (!hasSentinel.current) {
      then();
      return;
    }
    hasSentinel.current = false;
    expectedPop.current = then;
    window.history.back();
  }, []);

  const leaveNow = useCallback(
    (href: string, options: { replace?: boolean } = {}) => {
      dirty.current = false;
      dropSentinel(() => (options.replace ? router.replace(href) : router.push(href)));
    },
    [dropSentinel, router],
  );

  const leave = useCallback(
    (href: string) => {
      if (dirty.current) setPending({ kind: 'href', href });
      else leaveNow(href);
    },
    [leaveNow],
  );

  const confirm = () => {
    const target = pending;
    setPending(null);
    if (!target) return;
    dirty.current = false;
    if (target.kind === 'href') leaveNow(target.href);
    else {
      // Two entries back: the extra one and the form itself.
      hasSentinel.current = false;
      window.history.go(-2);
    }
  };

  const dialog = (
    <Dialog
      isOpen={pending !== null}
      onOpenChange={(open) => {
        if (!open) setPending(null);
      }}
      title="¿Salir sin guardar?"
      isDismissable={false}
      actions={
        <>
          <Button variant="destructive" onPress={confirm} className="w-full sm:w-auto">
            Salir sin guardar
          </Button>
          <Button
            variant="secondary"
            autoFocus
            onPress={() => setPending(null)}
            className="w-full sm:w-auto"
          >
            Seguir editando
          </Button>
        </>
      }
    >
      Perderás los cambios de esta receta.
    </Dialog>
  );

  return { leave, leaveNow, dialog };
}
