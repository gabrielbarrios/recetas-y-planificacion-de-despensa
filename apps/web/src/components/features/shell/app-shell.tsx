'use client';

import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { BottomNav, TopNavbar, buttonStyles, plural, type NavItem } from '@/components/ui';
import { useSyncStatus } from '@/data';
import { ConnectedSyncIndicator } from './connected-sync-indicator';
import { NAV_ITEMS } from './nav-items';
import { SavedRecipesNotices } from './saved-recipes-notices';
import { SyncAnnouncer } from './sync-announcer';
import { useFocusHeadingOnNavigation } from './use-focus-heading';

const MAIN_ID = 'contenido';

/**
 * Frame of every signed-in screen (USER_FLOWS §1, ARCHITECTURE D-13): skip
 * link, top navbar from 768 px, bottom bar below, and the main landmark with
 * room reserved so fixed bars never cover content or focus.
 */
export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const { conflicts, failed } = useSyncStatus();
  useFocusHeadingOnNavigation();

  // Conflicts and rejected changes are reviewed in Cuenta: flag that destination.
  const notice =
    conflicts > 0
      ? `${plural(conflicts, 'conflicto', 'conflictos')} por revisar`
      : failed > 0
        ? `${plural(failed, 'cambio', 'cambios')} con error`
        : undefined;
  const items: NavItem[] = NAV_ITEMS.map((item) =>
    item.href === '/cuenta/' ? { ...item, notice } : item,
  );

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
      <TopNavbar
        items={items}
        pathname={pathname}
        end={<ConnectedSyncIndicator />}
        className="hidden md:block"
      />
      <main
        id={MAIN_ID}
        // Focusable by script only, so the skip link moves keyboard focus here.
        tabIndex={-1}
        className={
          'mx-auto min-h-dvh max-w-(--content-max) px-4 outline-none md:px-6 lg:px-8 ' +
          'pb-[calc(var(--nav-bottom-height)+var(--safe-bottom)+24px)] md:pt-(--nav-top-height) md:pb-10'
        }
      >
        {children}
      </main>
      <BottomNav items={items} pathname={pathname} className="md:hidden" />
      <SyncAnnouncer />
      <SavedRecipesNotices />
    </>
  );
}
