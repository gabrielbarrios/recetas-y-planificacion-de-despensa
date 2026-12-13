'use client';

import type { ReactNode } from 'react';
import { RequireGuest } from '../shell/session-gate';
import { useFocusHeadingOnNavigation } from '../shell/use-focus-heading';

/** Guest guard plus focus handling when moving between auth screens. */
export function AuthArea({ children }: { children: ReactNode }) {
  useFocusHeadingOnNavigation();
  return <RequireGuest>{children}</RequireGuest>;
}
