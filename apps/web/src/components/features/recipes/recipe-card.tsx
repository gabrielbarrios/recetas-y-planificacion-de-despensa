'use client';

import { BookmarkCheck, CloudUpload } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { cx } from '@/components/ui';

export interface RecipeCardProps {
  uid: string;
  name: string;
  /** Picture address; null draws the "jar label" design. */
  imageUrl: string | null;
  isPending?: boolean;
  /** In Buscar: a recipe of somebody else the user already has a copy of (DESIGN_SYSTEM §6.1). */
  isSaved?: boolean;
  /** A copy saved from somebody else's recipe: the username of its author. */
  copiedFrom?: string | null;
  /** In Buscar, where everybody's recipes are mixed: this one is the user's. */
  isOwn?: boolean;
  /** Where the card leads; the recipe's page by default. */
  href?: string;
}

const BACKGROUNDS = [
  'bg-card-1',
  'bg-card-2',
  'bg-card-3',
  'bg-card-4',
  'bg-card-5',
  'bg-card-6',
] as const;

/** «Receta de @lucia»: who a copy was saved from. */
export function copiedFromText(authorName: string): string {
  return `Receta de @${authorName}`;
}

/** Stable color for a recipe: the same uid always gets the same one, also offline. */
export function cardColorIndex(uid: string): number {
  let hash = 0;
  for (let index = 0; index < uid.length; index += 1) {
    hash = (hash * 31 + uid.charCodeAt(index)) >>> 0;
  }
  return hash % BACKGROUNDS.length;
}

/**
 * DESIGN_SYSTEM §6.1: square card, one link named after the recipe. With a
 * picture: uniform 64 % overlay (white text passes on any photo). Without it,
 * or when it fails to load: a solid color chosen from the uid.
 */
export function RecipeCard({
  uid,
  name,
  imageUrl,
  isPending = false,
  isSaved = false,
  copiedFrom = null,
  isOwn = false,
  href,
}: RecipeCardProps) {
  const [failed, setFailed] = useState<string | null>(null);
  const showImage = imageUrl !== null && failed !== imageUrl;
  const initial = name.trim().charAt(0).toLocaleUpperCase('es-MX');

  return (
    <Link
      href={href ?? `/recetas/ver/?id=${uid}`}
      className={cx(
        'group @container relative flex aspect-square items-center justify-center overflow-hidden rounded-lg shadow-xs',
        'transition-[box-shadow,scale] duration-(--duration-fast) hover:shadow-sm active:scale-[0.98]',
        showImage ? 'bg-neutral-800' : BACKGROUNDS[cardColorIndex(uid)],
      )}
    >
      {showImage ? (
        <>
          <img
            src={imageUrl}
            alt=""
            loading="lazy"
            decoding="async"
            onError={() => setFailed(imageUrl)}
            className="absolute inset-0 size-full object-cover transition-transform duration-(--duration-slow) group-hover:scale-[1.04] motion-reduce:transition-none motion-reduce:group-hover:scale-100"
          />
          <span aria-hidden="true" className="absolute inset-0 bg-overlay-card" />
        </>
      ) : (
        <>
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-2 rounded-[10px] border border-white/28"
          />
          <span
            aria-hidden="true"
            className="pointer-events-none absolute -right-[4%] -bottom-[22%] font-display text-[70cqw] leading-none font-semibold text-white/10 select-none"
          >
            {initial}
          </span>
        </>
      )}
      <span className="relative flex max-w-full flex-col items-center gap-1 p-3 text-center text-white [text-shadow:0_1px_2px_rgb(0_0_0/0.4)]">
        <span className="line-clamp-3 font-display text-lg font-semibold text-balance wrap-anywhere @[200px]:text-xl">
          {name}
        </span>
        {copiedFrom ? (
          <>
            <span aria-hidden="true" className="line-clamp-1 text-sm font-medium wrap-anywhere">
              {copiedFromText(copiedFrom)}
            </span>
            <span className="sr-only">, {copiedFromText(copiedFrom)}</span>
          </>
        ) : null}
        {isSaved ? <span className="sr-only">, guardada en tus recetas</span> : null}
        {isOwn ? <span className="sr-only">, receta tuya</span> : null}
        {isPending ? <span className="sr-only">, pendiente de sincronizar</span> : null}
      </span>
      {isSaved ? (
        <span
          aria-hidden="true"
          title="Guardada en tus recetas"
          className="absolute top-2 right-2 flex size-7 items-center justify-center rounded-full bg-overlay-card text-white"
        >
          <BookmarkCheck size={16} />
        </span>
      ) : null}
      {isOwn ? (
        <span
          aria-hidden="true"
          className="absolute top-2 right-2 flex min-h-6 items-center rounded-full bg-overlay-card px-2 text-xs font-semibold text-white"
        >
          Tuya
        </span>
      ) : null}
      {isPending ? (
        <span
          aria-hidden="true"
          title="Pendiente de sincronizar"
          className="absolute top-2 left-2 flex size-7 items-center justify-center rounded-full bg-overlay-card text-white"
        >
          <CloudUpload size={16} />
        </span>
      ) : null}
    </Link>
  );
}
