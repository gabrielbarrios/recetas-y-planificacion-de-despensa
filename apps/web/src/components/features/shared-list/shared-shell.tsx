'use client';

import { ShoppingBasket } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { buttonStyles } from '@/components/ui';
import { useFocusHeadingOnNavigation } from '../shell/use-focus-heading';

const MAIN_ID = 'contenido';

/**
 * Minimal frame of the shared list page: skip link, the app name as a
 * discreet way into Despensa, and the main landmark. No navigation bars:
 * the page is only the list.
 */
export function SharedShell({ children }: { children: ReactNode }) {
  useFocusHeadingOnNavigation();
  return (
    <>
      <a
        href={`#${MAIN_ID}`}
        className={buttonStyles({
          size: 'sm',
          className: 'sr-only-focusable fixed top-2 left-2 z-(--z-toast)',
        })}
      >
        Saltar al contenido
      </a>
      <header className="mx-auto flex max-w-(--content-max) items-center px-4 pt-3 md:px-6 lg:px-8">
        <Link
          href="/"
          className="inline-flex min-h-11 items-center gap-2 rounded-sm font-display text-lg font-semibold text-fg"
        >
          <ShoppingBasket aria-hidden="true" size={22} className="text-primary" />
          Despensa
        </Link>
      </header>
      <main
        id={MAIN_ID}
        tabIndex={-1}
        className="mx-auto min-h-dvh max-w-(--content-max) px-4 pb-10 outline-none md:px-6 lg:px-8"
      >
        {children}
      </main>
    </>
  );
}
