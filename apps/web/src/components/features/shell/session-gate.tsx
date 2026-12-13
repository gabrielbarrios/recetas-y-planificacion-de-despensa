'use client';

import { usePathname, useRouter } from 'next/navigation';
import { useEffect, type ReactNode } from 'react';
import { useSessionState } from '@/data';
import { InitialDownload } from './initial-download';
import { LoadingScreen } from './loading-screen';

const LOGIN_PATH = '/login/';

/** Only same-site paths are accepted as a return target. */
export function safeNextPath(value: string | null): string {
  if (!value || !value.startsWith('/') || value.startsWith('//') || value.includes('\\'))
    return '/';
  return value;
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
