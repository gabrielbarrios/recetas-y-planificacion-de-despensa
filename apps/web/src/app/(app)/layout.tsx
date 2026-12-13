import type { ReactNode } from 'react';
import { AppShell } from '@/components/features/shell/app-shell';
import { RequireSession } from '@/components/features/shell/session-gate';

/** Signed-in area: session guard, then the navigation shell. */
export default function AppLayout({ children }: { children: ReactNode }) {
  return (
    <RequireSession>
      <AppShell>{children}</AppShell>
    </RequireSession>
  );
}
