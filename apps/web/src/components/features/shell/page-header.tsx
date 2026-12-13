import { ArrowLeft } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { ConnectedSyncIndicator } from './connected-sync-indicator';

export interface PageHeaderProps {
  title: string;
  /** Short line under the title. */
  children?: ReactNode;
  /** Link to the screen this one hangs from ("Recetas"), above the title. */
  back?: { href: string; label: string };
}

/**
 * Screen header: the page's only h1 (focus target after navigation) and, on
 * phones, the sync indicator at its right (DESIGN_SYSTEM §5.23). From 768 px
 * the indicator lives in the top navbar instead.
 */
export function PageHeader({ title, children, back }: PageHeaderProps) {
  return (
    <div className="pt-(--safe-top)">
      {back ? (
        <Link
          href={back.href}
          className="-ml-1 inline-flex min-h-11 items-center gap-1 rounded-sm px-1 text-sm font-medium text-link underline-offset-[3px] hover:underline md:mt-4 md:-mb-6"
        >
          <ArrowLeft aria-hidden="true" size={16} />
          {back.label}
        </Link>
      ) : null}
      <div className="flex min-h-14 items-center justify-between gap-3 md:min-h-0 md:pt-8">
        <h1 tabIndex={-1} className="min-w-0 text-2xl break-words text-fg md:text-3xl">
          {title}
        </h1>
        <ConnectedSyncIndicator className="md:hidden" />
      </div>
      {children ? <p className="mt-1 max-w-[65ch] text-base text-fg-muted">{children}</p> : null}
    </div>
  );
}
