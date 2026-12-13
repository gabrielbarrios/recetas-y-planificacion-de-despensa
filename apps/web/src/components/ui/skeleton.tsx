'use client';

import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { cx } from './cx';

export interface SkeletonProps {
  /** Tailwind size and radius classes matching the element it stands for. */
  className?: string;
  style?: CSSProperties;
}

/** One placeholder block. Decorative: the group announces the loading state. */
export function Skeleton({ className, style }: SkeletonProps) {
  return (
    <span
      aria-hidden="true"
      style={style}
      className={cx('block rounded-sm skeleton-shine', className)}
    />
  );
}

/** Three text lines (100 %, 92 %, 60 %). */
export function SkeletonText({ className }: { className?: string }) {
  return (
    <span aria-hidden="true" className={cx('flex flex-col gap-2', className)}>
      <Skeleton className="h-3.5 w-full" />
      <Skeleton className="h-3.5 w-[92%]" />
      <Skeleton className="h-3.5 w-[60%]" />
    </span>
  );
}

export interface SkeletonGroupProps {
  /** Announced to screen readers: "Cargando recetas…". */
  label: string;
  children: ReactNode;
  /** Delay before showing anything, so fast loads do not flash (150 ms). */
  delayMs?: number;
  className?: string;
}

/**
 * Container of a loading area (DESIGN_SYSTEM §5.17): `aria-busy`, a hidden
 * text for screen readers, and the blocks shown only after a short delay.
 */
export function SkeletonGroup({ label, children, delayMs = 150, className }: SkeletonGroupProps) {
  const [visible, setVisible] = useState(delayMs <= 0);

  useEffect(() => {
    if (delayMs <= 0) return;
    const timer = setTimeout(() => setVisible(true), delayMs);
    return () => clearTimeout(timer);
  }, [delayMs]);

  return (
    <div aria-busy="true" className={className}>
      <span role="status" className="sr-only">
        {label}
      </span>
      {visible ? children : null}
    </div>
  );
}
