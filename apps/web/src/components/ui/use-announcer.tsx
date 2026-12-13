'use client';

import { useCallback, useMemo, useState, type ReactNode } from 'react';

export interface Announcer {
  /** Says `message` to screen readers without moving focus. */
  announce: (message: string) => void;
  /** Render it once, anywhere inside the component. */
  region: ReactNode;
}

/**
 * Polite live region for results of an action that change nothing the user
 * is focused on (DESIGN_SYSTEM §7.6): "Paso 3 movido a la posición 2 de 5".
 */
export function useAnnouncer(): Announcer {
  // The counter makes two equal messages in a row different content, so the
  // second one is announced too.
  const [state, setState] = useState({ message: '', count: 0 });

  const announce = useCallback((message: string) => {
    setState((previous) => ({ message, count: previous.count + 1 }));
  }, []);

  const region = useMemo(
    () => (
      <div role="status" aria-live="polite" aria-atomic="true" className="sr-only">
        <span key={state.count}>{state.message}</span>
      </div>
    ),
    [state],
  );

  return { announce, region };
}
