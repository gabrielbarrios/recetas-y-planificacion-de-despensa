'use client';

import { usePathname } from 'next/navigation';
import { useEffect, useRef } from 'react';

/**
 * After a client-side navigation, moves focus to the new screen's h1 so
 * keyboard and screen-reader users land on the new content (DESIGN_SYSTEM §7.1).
 * The first load is left alone: the browser starts at the top of the document.
 */
export function useFocusHeadingOnNavigation(): void {
  const pathname = usePathname();
  const previous = useRef<string | null>(null);

  useEffect(() => {
    if (previous.current !== null && previous.current !== pathname) {
      const heading = document.querySelector<HTMLElement>('main h1');
      heading?.focus({ preventScroll: true });
      window.scrollTo({ top: 0 });
    }
    previous.current = pathname;
  }, [pathname]);
}
