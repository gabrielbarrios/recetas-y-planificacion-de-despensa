import type { LucideIcon } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { cx } from './cx';

export interface NavItem {
  href: string;
  label: string;
  icon: LucideIcon;
  /** Screen-reader text for the attention dot: "2 conflictos por revisar". */
  notice?: string;
}

/** A section is current on its own route and on every route below it. */
export function isCurrentSection(pathname: string, href: string): boolean {
  const path = pathname.endsWith('/') ? pathname : `${pathname}/`;
  const target = href.endsWith('/') ? href : `${href}/`;
  return target === '/' ? path === '/' : path.startsWith(target);
}

function NoticeDot({ text, className }: { text: string; className?: string }) {
  return (
    <>
      <span
        aria-hidden="true"
        className={cx('absolute size-2 rounded-full bg-danger ring-2 ring-surface', className)}
      />
      <span className="sr-only">. {text}</span>
    </>
  );
}

export interface TopNavbarProps {
  items: NavItem[];
  pathname: string;
  /** Right side: the sync status indicator. */
  end?: ReactNode;
  className?: string;
}

/** DESIGN_SYSTEM §5.22: fixed top bar for web from 768 px. Icon + text on every destination. */
export function TopNavbar({ items, pathname, end, className }: TopNavbarProps) {
  return (
    <header
      data-print-hidden=""
      className={cx(
        'fixed inset-x-0 top-0 z-(--z-nav) h-(--nav-top-height) border-b border-line bg-surface',
        className,
      )}
    >
      <div className="mx-auto flex h-full max-w-(--content-max) items-center gap-4 px-6 lg:gap-6 lg:px-8">
        <Link
          href="/"
          className="rounded-sm font-display text-[1.375rem] leading-none font-semibold text-primary-active"
        >
          Despensa
        </Link>
        <nav aria-label="Principal" className="min-w-0 flex-1">
          <ul className="flex items-center gap-1">
            {items.map(({ href, label, icon: Icon, notice }) => {
              const current = isCurrentSection(pathname, href);
              return (
                <li key={href}>
                  <Link
                    href={href}
                    aria-current={current ? 'page' : undefined}
                    className={cx(
                      'relative flex h-11 items-center gap-2 rounded-full px-2 text-sm lg:px-3',
                      'transition-colors duration-(--duration-fast)',
                      current
                        ? 'bg-primary-soft-strong font-bold text-primary-active'
                        : 'font-medium text-fg-muted hover:bg-surface-sunken hover:text-fg active:bg-neutral-200',
                    )}
                  >
                    <Icon aria-hidden="true" size={20} />
                    {label}
                    {notice ? <NoticeDot text={notice} className="top-2 right-1.5" /> : null}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
        {end}
      </div>
    </header>
  );
}

export interface BottomNavProps {
  items: NavItem[];
  pathname: string;
  className?: string;
}

/**
 * DESIGN_SYSTEM §5.23: fixed bottom bar (Android and web below 768 px). Five
 * equal targets, 64 px tall; the label is always visible, also at 320 px.
 */
export function BottomNav({ items, pathname, className }: BottomNavProps) {
  return (
    <nav
      aria-label="Principal"
      data-print-hidden=""
      className={cx(
        'fixed inset-x-0 bottom-0 z-(--z-nav) border-t border-line bg-surface pb-(--safe-bottom)',
        'shadow-[0_-2px_6px_rgb(34_29_24/0.08)]',
        className,
      )}
    >
      <ul className="flex h-(--nav-bottom-height)">
        {items.map(({ href, label, icon: Icon, notice }) => {
          const current = isCurrentSection(pathname, href);
          return (
            <li key={href} className="min-w-0 flex-1">
              <Link
                href={href}
                aria-current={current ? 'page' : undefined}
                className={cx(
                  'group flex h-full flex-col items-center justify-center gap-1 text-xs -outline-offset-2',
                  current ? 'font-bold text-primary-active' : 'font-semibold text-fg-muted',
                )}
              >
                <span
                  className={cx(
                    'relative flex h-8 w-14 items-center justify-center rounded-full',
                    'transition-colors duration-(--duration-fast)',
                    current
                      ? 'bg-primary-soft-strong'
                      : 'group-hover:bg-surface-sunken group-active:bg-neutral-200',
                  )}
                >
                  <Icon
                    aria-hidden="true"
                    size={24}
                    strokeWidth={1.75}
                    className="group-active:scale-[0.96]"
                  />
                  {notice ? <NoticeDot text={notice} className="top-0.5 right-2.5" /> : null}
                </span>
                <span>{label}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
