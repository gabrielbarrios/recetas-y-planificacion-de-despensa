'use client';

import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import { SHARED_LIST_PATH, SHARED_RECIPE_PATH } from '@despensa/shared';
import { useSessionState } from '@/data';
import { InitialDownload } from './initial-download';
import { LoadingScreen } from './loading-screen';

const LOGIN_PATH = '/login/';

/** The page of a shared list with its token, and nothing else. */
const SHARED_LIST_RETURN = new RegExp(
  `^${SHARED_LIST_PATH.replace(/\/$/, '')}/?\\?t=[A-Za-z0-9_-]{1,64}$`,
);

/** The page of a shared recipe with its token, and nothing else. */
const SHARED_RECIPE_RETURN = new RegExp(
  `^${SHARED_RECIPE_PATH.replace(/\/$/, '')}/?\\?t=[A-Za-z0-9_-]{1,64}$`,
);

/** «/compartida/?t=…»: where a shared link leads, as a same-origin path. */
export function sharedListPath(token: string): string {
  return `${SHARED_LIST_PATH}?t=${encodeURIComponent(token)}`;
}

/** True for the page of a shared list (`/compartida/?t=<token>`) and nothing else. */
export function isSharedListPath(value: string | null): value is string {
  return value !== null && SHARED_LIST_RETURN.test(value);
}

/** «/receta-compartida/?t=…»: the page of a shared recipe, as a same-origin path. */
export function sharedRecipePath(token: string): string {
  return `${SHARED_RECIPE_PATH}?t=${encodeURIComponent(token)}`;
}

/** True for the page of a shared recipe (`/receta-compartida/?t=<token>`) and nothing else. */
export function isSharedRecipePath(value: string | null): value is string {
  return value !== null && SHARED_RECIPE_RETURN.test(value);
}

/**
 * Only same-site paths are accepted as a return target. A path into a shared
 * page (list or recipe) must be exactly that page with its token: they are
 * the targets that arrive in links from outside the app (WhatsApp).
 */
export function safeNextPath(value: string | null): string {
  if (!value || !value.startsWith('/') || value.startsWith('//') || value.includes('\\'))
    return '/';
  // Control characters have no place in a path of the app.
  if ([...value].some((char) => char.charCodeAt(0) < 0x20 || char.charCodeAt(0) === 0x7f))
    return '/';
  if (value.startsWith(SHARED_LIST_PATH.replace(/\/$/, '')) && !isSharedListPath(value)) return '/';
  if (value.startsWith(SHARED_RECIPE_PATH.replace(/\/$/, '')) && !isSharedRecipePath(value)) {
    return '/';
  }
  return value;
}

/** «?next=…» of the current address, kept when moving between login and registro. */
export function nextQuery(search: string): string {
  const next = new URLSearchParams(search).get('next');
  const safe = safeNextPath(next);
  return safe === '/' ? '' : `?next=${encodeURIComponent(safe)}`;
}

/** What login and registro say when the user arrives from a shared list. */
export const SHARED_INTRO =
  'Para ver la lista de compras que te compartieron necesitas una cuenta de Despensa. Inicia sesión o crea una.';

/** What login and registro say when the user arrives to save a shared recipe. */
export const SHARED_RECIPE_INTRO =
  'Para guardar esta receta en tus recetas necesitas una cuenta de Despensa. Inicia sesión o crea una.';

export interface ReturnTarget {
  /** «?next=…» to keep on the links between login and registro. */
  query: string;
  /** Why an account is needed, when the user comes from a shared page; null otherwise. */
  intro: string | null;
}

/**
 * Where the auth screens send the user afterwards, read once on the client:
 * the `?next=` to keep on the links between login and registro, and whether
 * it is a shared list or recipe (the screens then say why an account is needed).
 */
export function useReturnTarget(): ReturnTarget {
  const [target, setTarget] = useState<ReturnTarget>({ query: '', intro: null });
  useEffect(() => {
    const next = safeNextPath(new URLSearchParams(window.location.search).get('next'));
    setTarget({
      query: nextQuery(window.location.search),
      intro: isSharedListPath(next)
        ? SHARED_INTRO
        : isSharedRecipePath(next)
          ? SHARED_RECIPE_INTRO
          : null,
    });
  }, []);
  return target;
}

/**
 * Guard of the app area (USER_FLOWS §1). Client-side only: it decides what to
 * show; real protection is the API's job (ARCHITECTURE D-01).
 */
export function RequireSession({ children }: { children: ReactNode }) {
  const state = useSessionState();
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    if (state.status !== 'guest') return;
    const target = `${pathname}${window.location.search}`;
    // After an explicit sign-out the next person starts at Home, not where the last one left.
    const signedOut = state.notice === null && state.signedOut === true;
    const query = target === '/' || signedOut ? '' : `?next=${encodeURIComponent(target)}`;
    router.replace(`${LOGIN_PATH}${query}`);
  }, [state, pathname, router]);

  if (state.status === 'ready') return children;
  if (state.status === 'preparing') {
    return (
      <InitialDownload
        username={state.user.username}
        progress={state.progress}
        error={state.error}
      />
    );
  }
  return <LoadingScreen />;
}

/**
 * Pages anyone can open (a shared recipe): visitors see them as they are,
 * signed-in users once their account is open. Nobody is redirected.
 */
export function OptionalSession({ children }: { children: ReactNode }) {
  const state = useSessionState();
  if (state.status === 'ready' || state.status === 'guest') return children;
  if (state.status === 'preparing') {
    return (
      <InitialDownload
        username={state.user.username}
        progress={state.progress}
        error={state.error}
      />
    );
  }
  return <LoadingScreen />;
}

/** Auth screens: a signed-in user is sent to the route they wanted, or Home. */
export function RequireGuest({ children }: { children: ReactNode }) {
  const state = useSessionState();
  const router = useRouter();

  useEffect(() => {
    if (state.status !== 'ready') return;
    const next = new URLSearchParams(window.location.search).get('next');
    router.replace(safeNextPath(next));
  }, [state.status, router]);

  if (state.status === 'guest') return children;
  if (state.status === 'preparing') {
    return (
      <InitialDownload
        username={state.user.username}
        progress={state.progress}
        error={state.error}
      />
    );
  }
  return <LoadingScreen />;
}
